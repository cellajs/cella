// review status:unreviewed

import { sql } from 'drizzle-orm';
import { LogicalReplicationService, type Pgoutput, type PgoutputPlugin } from 'pg-logical-replication';
import { appConfig } from 'shared';
import { verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { findBooksRequest, requestBooks } from '#/modules/entities/sync-requests';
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
import { readLostCaseFacts, readSyncStateIfMissing, rebuildBooks, rebuildWasInterrupted } from './verify';

const { walLagUnhealthyBytes } = resourceLimits.health;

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
 * Makes sure a readable slot exists: an invalidated slot or one stuck at the WAL bound is dropped and made anew.
 * @returns `held` while another CDC process reads the slot, `created` for a new slot, `unknown` if the lookup failed.
 * @throws When a slot could not be made: the attempt fails, and nothing is settled while there is no slot.
 */
export async function provisionReplicationSlot(): Promise<'present' | 'held' | 'created' | 'unknown'> {
  try {
    const slot = (
      await cdcDb.execute<{ wal_status: string | null; active: boolean }>(
        sql`SELECT wal_status, active FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME}`,
      )
    ).rows[0];
    if (slot?.active) return 'held';
    const { failure, stuck } = replicationState;
    const atWalBound = stuck && metrics.lagBytes !== null && metrics.lagBytes >= walLagUnhealthyBytes;
    if (slot && slot.wal_status !== 'lost' && !atWalBound) return 'present';
    if (!slot) {
      log.info(`Replication slot '${env.CDC_SLOT_NAME}' not found, creating...`);
    } else if (slot.wal_status === 'lost') {
      log.error(`Replication slot '${env.CDC_SLOT_NAME}' was invalidated: Postgres removed WAL it still needed`);
    } else {
      log.error(`Replication slot '${env.CDC_SLOT_NAME}' reached the WAL bound while CDC failed: it is dropped`, {
        ...failure,
        lagBytes: metrics.lagBytes,
      });
    }
    if (slot) await cdcDb.execute(sql`SELECT pg_drop_replication_slot(${env.CDC_SLOT_NAME})`);
  } catch (error) {
    log.warn('Could not look up or create the replication slot', { err: error, slotName: env.CDC_SLOT_NAME });
    return 'unknown';
  }

  // The rebuild request precedes the slot: if CDC stops before the rebuild commits, its next start finds the request.
  if ((await readLostCaseFacts()).lastActivityAt) await requestBooks(cdcDb, 'rebuild');
  await cdcDb.execute(sql`SELECT pg_create_logical_replication_slot(${env.CDC_SLOT_NAME}, 'pgoutput')`);
  // The status timer would repeat the old slot's position, and the WAL bound check would read its lag.
  replicationState.lastAckedLsn = null;
  metrics.lagBytes = null;
  await metrics.pollLag();
  log.info(`Replication slot '${env.CDC_SLOT_NAME}' created`);
  return 'created';
}

interface SubscriptionSteps {
  createClient: () => LogicalReplicationService;
  checkSetup: () => Promise<string[]>;
  settle: (slotCreated: boolean) => Promise<void>;
}

/** Between two subscriptions, rebuilds the books from the tables in each case the WAL cannot repair. */
export async function settleLostCases(slotCreated: boolean): Promise<void> {
  await readSyncStateIfMissing();
  const { lastActivityAt, countersAreLost } = await readLostCaseFacts();
  if (slotCreated && lastActivityAt) {
    const { failure } = replicationState;
    const unrecorded = { unrecordedFrom: lastActivityAt, unrecordedUntil: getIsoDate() };
    return rebuildBooks('lost_slot', failure ? { positionFrom: failure.position, error: failure.error, ...unrecorded } : unrecorded);
  }
  if (countersAreLost) return rebuildBooks('lost_counters');
  if (rebuildWasInterrupted()) return rebuildBooks('interrupted');

  // Checked last: a rebuild above answers the request, and a new slot's uncommitted rebuild left its request.
  if ((await findBooksRequest(cdcDb)) === 'rebuild') return rebuildBooks('requested');
}

/**
 * Subscribes until shutdown; each subscription starts at the slot's acknowledged position with empty buffers.
 * Changes received but not acknowledged arrive again, and a flush records each change once however often it arrives.
 */
export async function subscribeWithReconnect(
  plugin: PgoutputPlugin,
  { createClient = createReplicationClient, checkSetup = checkReplicationSetup, settle = settleLostCases }: Partial<SubscriptionSteps> = {},
): Promise<void> {
  while (!replicationState.stopping) {
    let client: LogicalReplicationService | null = null;
    try {
      // A subscription takes the slot: it waits for an API to hand the changes to.
      await wsClient.whenConnected();

      // Checked before the slot: a slot created before its publication exists can never be read.
      replicationState.setupProblems = await checkSetup();
      if (replicationState.setupProblems.length)
        throw new Error(`Replication setup does not match CDC: ${replicationState.setupProblems.join('; ')}`);

      // Checked every attempt: dropping the database removes its slots, and an unreachable database gets no slot.
      const slot = await provisionReplicationSlot();

      // Buffers reset first: a flush still in flight belongs to the ended subscription, and its changes are read again.
      // Only the process that can take the slot settles lost cases: while another holds it, the subscribe below fails.
      await resetBuffers();
      if (slot !== 'held') await settle(slot === 'created');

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
