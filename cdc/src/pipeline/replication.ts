// review:unreviewed

import { sql } from 'drizzle-orm';
import { LogicalReplicationService, type Pgoutput, type PgoutputPlugin } from 'pg-logical-replication';
import { appConfig } from 'shared';
import { verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { findSyncCounterRequest, requestSyncCounters } from '#/modules/entities/sync-requests';
import { getIsoDate } from '#/utils/iso-date';
import { resourceLimits } from '../constants';
import { env } from '../env';
import { metrics } from '../lib/cdc-metrics';
import { cdcDb, sslCa } from '../lib/db';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { checkReplicationSetup } from '../lib/setup-check';
import { sendHealthReport } from '../network/health-reporter';
import { wsClient } from '../network/websocket-client';
import { collectMessage, flushHasFailed, resetBuffers, scheduleIdleCheck } from './collect-message';
import { readResetState, readSyncStateIfMissing, rebuildSyncCounters, rebuildWasInterrupted } from './verify';

/** Verified TLS that matches the query connection's, on a URL that asks for a replication connection. */
function replicationConnection() {
  const { connectionString, ssl } = verifiedPostgresConnection(env.DATABASE_CDC_URL, sslCa);
  const replicationUrl = new URL(connectionString);
  if (!replicationUrl.searchParams.has('replication')) {
    replicationUrl.searchParams.set('replication', 'database');
  }
  return { connectionString: replicationUrl.toString(), ssl };
}

/** The replication client of one subscription: the reconnect loop creates a new client for every subscription. */
export function createReplicationClient(): LogicalReplicationService {
  const client = new LogicalReplicationService(
    {
      // Certificate identity is pinned to the dialed host in production.
      ...replicationConnection(),
      application_name: `${appConfig.slug}-cdc`,
      // Probes detect a peer that disappeared without closing the connection, and the read then fails normally.
      keepAlive: true,
      keepAliveInitialDelayMillis: 30_000,
    },
    { acknowledge: { auto: false, timeoutSeconds: 0 }, flowControl: { enabled: true } },
  );

  // Flow control waits for the returned promise before the next message: a CDC that is behind holds the stream.
  // Queued messages of a replaced client are skipped: the next subscription reads their stream again.
  client.on('data', (lsn: string, message: Pgoutput.Message) => (replicationState.client === client ? collectMessage(lsn, message) : undefined));

  // The API learns at once that CDC reads the stream: the next scheduled health report is up to 15 seconds away.
  client.on('start', () => {
    void metrics
      .pollLag()
      .then(sendHealthReport)
      .catch(() => {});
  });

  // The loop logs what ends a subscription, once. An emitter without a listener for `error` would throw it.
  client.on('error', (error: Error) => {
    log.debug('Replication connection error', { err: error });
  });

  // The idle check runs after this turn: data messages from the same socket read reach their handlers first.
  client.on('heartbeat', (lsn: string) => {
    replicationState.lastKeepaliveLsn = lsn;
    scheduleIdleCheck();
  });

  // Postgres drops a connection silent for `wal_sender_timeout`, and nothing is sent while a flush holds the stream.
  // The timer never acknowledges a new position; before the first acknowledgement, 0/0 leaves the slot in place.
  const statusTimer = setInterval(() => {
    if (replicationState.client !== client) return clearInterval(statusTimer);
    void client.acknowledge(replicationState.lastAckedLsn ?? '0/00000000').catch(() => {});
  }, resourceLimits.replication.statusIntervalMs);
  statusTimer.unref?.();

  return client;
}

/**
 * Looks the slot up, and drops one that Postgres invalidated or that keeps WAL up to the bound, whatever held CDC up.
 * @returns `held` while another CDC process reads the slot, `missing` when one has to be made.
 * @throws When the slot could not be looked up or dropped: the attempt fails.
 */
export async function findReplicationSlot(): Promise<'present' | 'held' | 'missing'> {
  const { rows } = await cdcDb.execute<{ wal_status: string | null; active: boolean; lag_bytes: string | null }>(
    sql`SELECT wal_status, active, pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)::text AS lag_bytes
        FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME}`,
  );
  const slot = rows.at(0);
  if (!slot) return 'missing';
  if (slot.active) return 'held';

  const lagBytes = Number(slot.lag_bytes);
  const isLost = slot.wal_status === 'lost';
  if (!isLost && lagBytes < resourceLimits.health.walLagUnhealthyBytes) return 'present';
  log.error(
    `Replication slot '${env.CDC_SLOT_NAME}' ${isLost ? 'was invalidated: Postgres removed WAL it still needed' : 'reached the WAL bound: it is dropped'}`,
    {
      ...replicationState.failure,
      lagBytes,
    },
  );
  await cdcDb.execute(sql`SELECT pg_drop_replication_slot(${env.CDC_SLOT_NAME})`);
  return 'missing';
}

export async function createReplicationSlot(): Promise<void> {
  // The rebuild request precedes the slot: if CDC stops before the rebuild commits, its next start finds the request.
  await requestSyncCounters(cdcDb, 'rebuild');
  await cdcDb.execute(sql`SELECT pg_create_logical_replication_slot(${env.CDC_SLOT_NAME}, 'pgoutput')`);
  // The status timer would repeat the old slot's position, and health would report its lag.
  replicationState.lastAckedLsn = null;
  metrics.lagBytes = null;
  await metrics.pollLag();
  log.info(`Replication slot '${env.CDC_SLOT_NAME}' created`);
}

interface SubscriptionSteps {
  createClient: () => LogicalReplicationService;
  checkSetup: () => Promise<string[]>;
  settle: (slotCreated: boolean) => Promise<void>;
}

/** Between two subscriptions, rebuilds the books from the tables in each case the WAL cannot repair. */
export async function runFullResets(slotCreated: boolean): Promise<void> {
  await readSyncStateIfMissing();
  const { lastActivityAt, countersAreLost } = await readResetState();
  if (slotCreated) {
    const { failure } = replicationState;
    return rebuildSyncCounters('lost_slot', {
      ...(failure && { positionFrom: failure.position, error: failure.error }),
      ...(lastActivityAt && { unrecordedFrom: lastActivityAt, unrecordedUntil: getIsoDate() }),
    });
  }
  if (countersAreLost) return rebuildSyncCounters('lost_counters');
  if (rebuildWasInterrupted()) return rebuildSyncCounters('interrupted');

  // Checked last: a rebuild above answers the request, and a new slot's uncommitted rebuild left its request.
  if ((await findSyncCounterRequest(cdcDb)) === 'rebuild') return rebuildSyncCounters('requested');
}

/**
 * Subscribes until shutdown; each subscription starts at the slot's acknowledged position with empty buffers.
 * Changes received but not acknowledged arrive again, and a flush records each change once however often it arrives.
 */
export async function subscribeWithReconnect(
  plugin: PgoutputPlugin,
  { createClient = createReplicationClient, checkSetup = checkReplicationSetup, settle = runFullResets }: Partial<SubscriptionSteps> = {},
): Promise<void> {
  while (!replicationState.stopping) {
    let client: LogicalReplicationService | null = null;
    try {
      // A subscription takes the slot: it waits for an API to hand the changes to.
      await wsClient.whenConnected();

      // Before the setup check, which may refuse for days: the WAL the slot keeps meanwhile would fill the disk.
      const slot = await findReplicationSlot();

      // Before a slot is made: one made before its publication exists can never be read.
      replicationState.setupProblems = await checkSetup();
      if (replicationState.setupProblems.length)
        throw new Error(`Replication setup does not match CDC: ${replicationState.setupProblems.join('; ')}`);

      if (slot === 'missing') await createReplicationSlot();

      // Buffers reset first: a flush still in flight belongs to the ended subscription, and its changes are read again.
      // Only the process that can take the slot settles lost cases: while another holds it, the subscribe below fails.
      await resetBuffers();
      if (slot !== 'held') await settle(slot === 'missing');

      // No client is created after a shutdown: a shutdown during this attempt stopped the previous client.
      if (replicationState.stopping) break;
      client = createClient();
      replicationState.client = client;

      log.info('Subscribing to replication slot...');
      replicationState.subscribed = true;
      try {
        await client.subscribe(plugin, env.CDC_SLOT_NAME);
      } finally {
        replicationState.subscribed = false;
      }

      // A failed flush ends the subscription without an error: wait before the same changes are read again.
      if (flushHasFailed() && !replicationState.stopping) {
        const { failure, readAgainDelayMs, stuck } = replicationState;
        log[stuck ? 'error' : 'warn']('Reading again after a failed flush', { ...failure, readAgainDelayMs });
        await new Promise((resolve) => setTimeout(resolve, readAgainDelayMs));
      }
    } catch (error) {
      if (replicationState.stopping) break;
      // The stream of this attempt is over, but its client can still hold a connection and queued messages.
      await client?.stop().catch(() => {});
      // Recorded like a failed flush, with the same waits; a failure the stream had shown keeps its position.
      replicationState.recordFailure(replicationState.failure?.position ?? null, error);
      const { readAgainDelayMs, stuck } = replicationState;
      log[stuck ? 'error' : 'warn'](`Subscription to replication slot '${env.CDC_SLOT_NAME}' failed, next attempt in ${readAgainDelayMs / 1000}s`, {
        err: error,
      });
      await new Promise((resolve) => setTimeout(resolve, readAgainDelayMs));
    }
  }
}
