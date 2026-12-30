// review:unreviewed

import { sql } from 'drizzle-orm';
import { LogicalReplicationService, type Pgoutput, type PgoutputPlugin } from 'pg-logical-replication';
import { appConfig } from 'shared';
import { verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { findSyncCounterRequest, requestSyncCounters } from '#/modules/entities/sync-requests';
import { getIsoDate } from '#/utils/iso-date';
import { resourceLimits } from '../constants';
import { env } from '../env';
import { cdcMetrics } from '../lib/cdc-metrics';
import { cdcDb, sslCa } from '../lib/db';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { checkReplicationSetup } from '../lib/setup-check';
import { sendHealthReport } from '../network/health-reporter';
import { wsClient } from '../network/websocket-client';
import { acknowledgeStatus, collectMessage, flushHasFailed, resetBuffers } from './collect-message';
import { findResetState, loadSyncState, rebuildSyncCounters } from './sync-counters';

interface SubscriptionSteps {
  createClient: () => LogicalReplicationService;
  checkSetup: () => Promise<string[]>;
  settle: (slotCreated: boolean) => Promise<void>;
}

/**
 * Reconnect loop until shutdown; each subscription starts at the slot's acknowledged LSN with empty buffers and
 * lives while the socket to the API is open. Unacknowledged changes replay idempotently.
 */
export async function subscribeWithReconnect(
  plugin: PgoutputPlugin,
  { createClient = createReplicationClient, checkSetup = checkReplicationSetup, settle = runFullResets }: Partial<SubscriptionSteps> = {},
): Promise<void> {
  wsClient.onAway = () => void replicationState.client?.stop();
  let waitsForSlot = false;
  // Stays set while the rebuild of a new slot fails: its next attempt keeps the reason `lost_slot`.
  let slotCreated = false;

  while (!replicationState.stopping) {
    let client: LogicalReplicationService | null = null;
    try {
      // Wait for API WebSocket connectivity before taking the replication slot.
      await wsClient.whenConnected();

      // Drop stale/bloated slots before setup checks to prevent unbounded WAL growth.
      const slot = await findReplicationSlot();

      // Validate setup before creating a slot; a slot created without its publication cannot be read.
      replicationState.setupProblems = await checkSetup();
      if (replicationState.setupProblems.length)
        throw new Error(`Replication setup does not match CDC: ${replicationState.setupProblems.join('; ')}`);

      // No subscribe ahead of `settle`: the process that holds the slot may end inside the fence of a rebuild.
      if (slot === 'held') {
        if (!waitsForSlot) log.info(`Another process reads replication slot '${env.CDC_SLOT_NAME}': waiting until it lets go`);
        waitsForSlot = true;
        await new Promise((resolve) => setTimeout(resolve, replicationState.readAgainDelayMs));
        continue;
      }
      waitsForSlot = false;

      if (slot === 'missing') {
        await createReplicationSlot();
        slotCreated = true;
      }

      // Reset buffers before full resets.
      await resetBuffers();
      await settle(slotCreated);
      slotCreated = false;

      // Stop before creating a new client if shutdown began during setup.
      if (replicationState.stopping) break;
      // The socket may have closed during setup, with no client to stop.
      if (!wsClient.isConnected()) continue;
      client = createClient();
      replicationState.client = client;

      log.info('Subscribing to replication slot...');
      replicationState.subscribed = true;
      try {
        await client.subscribe(plugin, env.CDC_SLOT_NAME);
      } finally {
        replicationState.subscribed = false;
      }

      // Failed flushes end subscription without throwing; back off before replay.
      if (flushHasFailed() && !replicationState.stopping) {
        const { failure, readAgainDelayMs, stuck } = replicationState;
        log[stuck ? 'error' : 'warn']('Reading again after a failed flush', { ...failure, readAgainDelayMs });
        await new Promise((resolve) => setTimeout(resolve, readAgainDelayMs));
      }
    } catch (error) {
      if (replicationState.stopping) break;
      // Stop the failed client to release its database connection and queued messages.
      await client?.stop().catch(() => {});
      // Share failure backoff with flush failures, preserving any active failing LSN.
      replicationState.recordFailure(replicationState.failure?.position ?? null, error);
      const { readAgainDelayMs, stuck } = replicationState;
      log[stuck ? 'error' : 'warn'](`Subscription to replication slot '${env.CDC_SLOT_NAME}' failed, next attempt in ${readAgainDelayMs / 1000}s`, {
        err: error,
      });
      await new Promise((resolve) => setTimeout(resolve, readAgainDelayMs));
    }
  }
}

/** Creates a fresh replication client for one subscription attempt. */
export function createReplicationClient(): LogicalReplicationService {
  const client = new LogicalReplicationService(
    {
      // Certificate identity is pinned to the dialed host in production.
      ...replicationConnection(),
      application_name: `${appConfig.slug}-cdc`,
      // TCP keepalives detect dropped peers and fail stalled reads.
      keepAlive: true,
      keepAliveInitialDelayMillis: 30_000,
    },
    { acknowledge: { auto: false, timeoutSeconds: 0 }, flowControl: { enabled: true } },
  );

  // Flow control pauses delivery on the returned promise; ignore queued messages from replaced clients.
  client.on('data', (lsn: string, message: Pgoutput.Message) => (replicationState.client === client ? collectMessage(lsn, message) : undefined));

  // Report active status immediately without waiting for the 15s health timer.
  client.on('start', () => {
    void cdcMetrics
      .pollLag()
      .then(sendHealthReport)
      .catch(() => {});
  });

  // Suppress unhandled EventEmitter throws; the reconnect loop logs subscription errors.
  client.on('error', (error: Error) => {
    log.debug('Replication connection error', { err: error });
  });

  client.on('heartbeat', (lsn: string) => {
    replicationState.lastKeepaliveLsn = lsn;
  });

  // Keeps the connection inside `wal_sender_timeout` during long flushes, and moves the slot while CDC is idle.
  const statusTimer = setInterval(() => {
    if (replicationState.client !== client) return clearInterval(statusTimer);
    void acknowledgeStatus().catch(() => {});
  }, resourceLimits.replication.statusIntervalMs);
  statusTimer.unref();

  return client;
}

/** Builds a verified TLS replication connection config from `DATABASE_CDC_URL`. */
function replicationConnection() {
  const { connectionString, ssl } = verifiedPostgresConnection(env.DATABASE_CDC_URL, sslCa);
  const replicationUrl = new URL(connectionString);
  if (!replicationUrl.searchParams.has('replication')) {
    replicationUrl.searchParams.set('replication', 'database');
  }
  return { connectionString: replicationUrl.toString(), ssl };
}

/** Rebuilds sync counters between subscriptions for unrecoverable states the WAL cannot repair. */
export async function runFullResets(slotCreated: boolean): Promise<void> {
  const interrupted = await loadSyncState();
  const { lastActivityAt, countersAreLost } = await findResetState();
  if (slotCreated) {
    const { failure } = replicationState;
    return rebuildSyncCounters('lost_slot', null, {
      ...(failure && { positionFrom: failure.position, error: failure.error }),
      ...(lastActivityAt && { unrecordedFrom: lastActivityAt, unrecordedUntil: getIsoDate() }),
    });
  }
  if (countersAreLost) return rebuildSyncCounters('lost_counters', null);
  // Ahead of an interrupted rebuild, which may cover a list: the request of a lost slot whose rebuild did not commit asks for all.
  if ((await findSyncCounterRequest(cdcDb)) === 'rebuild') return rebuildSyncCounters('requested', null);
  if (interrupted) return rebuildSyncCounters('interrupted', interrupted.organizationIds);
}

/**
 * Checks the replication slot and drops it if invalidated or over `walLagUnhealthyBytes`.
 * @returns `held` if another process reads the slot, `missing` if creation is needed, or `present`.
 * @throws If querying or dropping the slot fails.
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
  // Record rebuild request before creating the slot; a crash before rebuild completes retries on next start.
  await requestSyncCounters(cdcDb, 'rebuild');
  await cdcDb.execute(sql`SELECT pg_create_logical_replication_slot(${env.CDC_SLOT_NAME}, 'pgoutput')`);
  // Clear what the previous slot reported before polling the new slot: a failed poll keeps the stored values.
  replicationState.lastAckedLsn = null;
  cdcMetrics.lagBytes = null;
  cdcMetrics.slotStatus = null;
  await cdcMetrics.pollLag();
  log.info(`Replication slot '${env.CDC_SLOT_NAME}' created`);
}
