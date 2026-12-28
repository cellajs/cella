// review:unreviewed

import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '#/db/create-pg-connection';
import { toIsoTimestamp } from '#/db/utils/timestamp-columns';
import { activitiesTable } from '#/modules/activities/activities-db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { isForwardOnlyCounterKey, isPlainCountKey } from '#/modules/entities/counter-keys';
import { computeChannelCounters, recountChannelCounters } from '#/modules/entities/counters-queries';
import { completeSyncCounterRequest, findSyncCounterRequest, requestSyncCounters } from '#/modules/entities/sync-requests';
import { type SyncCorrection, type SyncFence, syncIncidentsTable, syncStateId, syncStateTable } from '#/modules/entities/sync-state-db';
import { resourceLimits } from '../constants';
import { cdcDb, type Executor } from '../lib/db';
import { fence, fenceMessagePrefix } from '../lib/fence';
import { log } from '../lib/pino';
import { replicationStatus } from '../lib/replication-health-status';
import { replicationState } from '../lib/replication-state';
import { sendHealthReport } from '../network/health-reporter';
import type { CounterDeltas } from '../types';
import { runBetweenFlushes } from './collect-message';

const { countTimeoutMs, verifyTimeoutMs, verifyRetryMs, verifyHourUtc, requestPollMs } = resourceLimits.syncCounters;

type InsertIncidentModel = typeof syncIncidentsTable.$inferInsert;

type IncidentReason = InsertIncidentModel['reason'];

type IncidentDetails = Pick<
  InsertIncidentModel,
  'positionFrom' | 'error' | 'xid' | 'discardedChanges' | 'corrections' | 'unrecordedFrom' | 'unrecordedUntil'
>;

/**
 * Compares stored sync counters against a snapshot recount; forward-only counters may lead but never trail.
 * @returns Mismatched counter entries; empty when sync counters match.
 */
export function compareSyncCounters(stored: CounterDeltas, counted: CounterDeltas, alreadyCounted: CounterDeltas): SyncCorrection[] {
  const differences: SyncCorrection[] = [];
  for (const [channelId, countedCounts] of counted) {
    const storedCounts = stored.get(channelId) ?? {};
    const seenCounts = alreadyCounted.get(channelId) ?? {};
    for (const key of new Set([...Object.keys(countedCounts), ...Object.keys(storedCounts)])) {
      const countedValue = Number(countedCounts[key] ?? 0);
      if (isForwardOnlyCounterKey(key)) {
        const storedValue = Number(storedCounts[key] ?? 0);
        if (countedValue > storedValue) differences.push({ channelId, key, stored: storedValue, counted: countedValue });
      } else if (isPlainCountKey(key)) {
        const expected = Number(storedCounts[key] ?? 0) + (seenCounts[key] ?? 0);
        if (expected !== countedValue) differences.push({ channelId, key, stored: expected, counted: countedValue });
      }
    }
  }
  return differences;
}

async function readStoredCounters(db: Executor): Promise<CounterDeltas> {
  const rows = await db.execute<{ channel_id: string; counts: Record<string, number> }>(sql`SELECT channel_id, counts FROM channel_counters`);
  return new Map(rows.rows.map((row) => [row.channel_id, row.counts]));
}

/**
 * Captures the recount snapshot and emits a non-transactional fence message immediately into the WAL.
 * @returns Raw `pg_current_snapshot()` text.
 */
async function openRecount(tx: Tx, fenceId: string, timeoutMs: number): Promise<string> {
  const { snapshot } = (await tx.execute<{ snapshot: string }>(sql`SELECT pg_current_snapshot()::text AS snapshot`)).rows[0];
  await cdcDb.execute(sql`SELECT pg_logical_emit_message(false, ${fenceMessagePrefix}, ${fenceId})`);
  await tx.execute(sql`SELECT set_config('statement_timeout', ${String(timeoutMs)}, true)`);
  return snapshot;
}

/** Minimum generation in epoch minutes to prevent reuse after database restore. */
const nextGeneration = sql`GREATEST(${syncStateTable.generation} + 1, floor(extract(epoch FROM now()) / 60)::int)`;

/**
 * Advances generation and records an incident inside the counter rebuild transaction.
 * @returns New sync counter generation.
 */
async function writeIncident(tx: Tx, reason: IncidentReason, details: IncidentDetails): Promise<number> {
  await tx.insert(syncStateTable).values({ id: syncStateId }).onConflictDoNothing();
  const [state] = await tx
    .update(syncStateTable)
    .set({ generation: nextGeneration })
    .where(eq(syncStateTable.id, syncStateId))
    .returning({ generation: syncStateTable.generation });
  await tx.insert(syncIncidentsTable).values({ reason, ...details, generation: state.generation });
  return state.generation;
}

/** True for expected rebuilds (explicit request, initial slot, or declared bulk write). */
const isExpectedRebuild = (reason: IncidentReason, details: IncidentDetails): boolean =>
  reason === 'requested' ||
  (reason === 'lost_slot' && !details.unrecordedFrom) ||
  (reason === 'bulk_write' && !details.error?.startsWith('oversized:'));

/** Updates runtime generation, sends an immediate health report, and logs rebuild details. */
function reportRebuild(reason: IncidentReason, generation: number, details: IncidentDetails): void {
  replicationState.generation = generation;
  sendHealthReport();
  log[isExpectedRebuild(reason, details) ? 'info' : 'error']('Sync counters rebuilt from the tables: clients refetch', {
    reason,
    generation,
    ...details,
    corrections: details.corrections?.slice(0, 20),
    correctionCount: details.corrections?.length ?? 0,
  });
}

/** Active verify/rebuild count; prevents overlapping fence operations. */
let operations = 0;

/** True if an open rebuild fence was found in `sync_state` at startup. */
let fenceLeftOpen = false;

let syncStateLoaded = false;

/** Epoch ms of the last unsuccessful verify attempt. */
let verifyGaveUpAt = 0;

/** Closes the rebuild fence and clears `sync_state.fence` once the stream passes it. */
function closeFenceWhenPassed(fenceId: string): void {
  void fence
    .whenPassed()
    .then(async (passed) => {
      if (!passed || fence.id !== fenceId) return;
      fence.close();
      await cdcDb
        .update(syncStateTable)
        .set({ fence: null })
        .where(and(eq(syncStateTable.id, syncStateId), sql`${syncStateTable.fence}->>'id' = ${fenceId}`));
      log.info('The stream has passed the rebuild: every change counts again');
    })
    .catch((error) => log.warn('Could not clear the rebuild fence', { err: error }));
}

/**
 * Rebuilds sync counters from tables between flushes and advances generation to trigger client refetch.
 * Commits counters, fence, incident, and generation atomically.
 */
export async function rebuildSyncCounters(reason: IncidentReason, details: IncidentDetails = {}): Promise<void> {
  operations += 1;
  try {
    const fenceId = randomUUID();
    const generation = await runBetweenFlushes(async () => {
      let snapshot = '';
      const committed = await cdcDb.transaction(
        async (tx) => {
          snapshot = await openRecount(tx, fenceId, countTimeoutMs);
          await recountChannelCounters({ var: { db: tx } });
          const next = await writeIncident(tx, reason, details);
          const kept: SyncFence = { id: fenceId };
          await tx.update(syncStateTable).set({ fence: kept }).where(eq(syncStateTable.id, syncStateId));
          // Satisfies any pending rebuild request while keeping unrelated verify requests intact.
          await completeSyncCounterRequest(tx, 'rebuild');
          return next;
        },
        { isolationLevel: 'repeatable read' },
      );
      // Open fence before releasing the flush lock; subsequent flushes exclude snapshot-visible changes.
      fence.open('rebuild', snapshot, fenceId);
      closeFenceWhenPassed(fenceId);
      return committed;
    });

    reportRebuild(reason, generation, details);
    fenceLeftOpen = false;
    // Only a new slot advances past a failing LSN; other rebuilds still replay the failing change.
    if (reason === 'lost_slot') replicationState.clearFailure();
  } finally {
    operations -= 1;
  }
}

/**
 * Verifies sync counters against tables while replication runs; triggers a rebuild on mismatch.
 * @returns Differences found (empty when matching), or null if skipped or timed out.
 */
export async function verifySyncCounters(): Promise<SyncCorrection[] | null> {
  if (operations > 0 || fence.mode || replicationStatus() !== 'active') return null;
  operations += 1;
  const fenceId = randomUUID();
  let stored: CounterDeltas = new Map();
  let counted: CounterDeltas = new Map();
  let counting: Promise<void> = Promise.resolve();
  let timer: NodeJS.Timeout | undefined;

  try {
    await runBetweenFlushes(
      () =>
        new Promise<void>((taken, failed) => {
          counting = cdcDb.transaction(
            async (tx) => {
              const snapshot = await openRecount(tx, fenceId, verifyTimeoutMs);
              fence.open('verify', snapshot, fenceId);
              taken();
              stored = await readStoredCounters(tx);
              counted = await computeChannelCounters({ var: { db: tx } });
            },
            { isolationLevel: 'repeatable read' },
          );
          counting.catch(failed);
        }),
    );

    const passed = await Promise.race([
      Promise.all([counting, fence.whenPassed()]).then(([, streamPassed]) => streamPassed),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), verifyTimeoutMs);
        timer.unref?.();
      }),
    ]);
    if (!passed || fence.id !== fenceId) {
      log.warn('Verify abandoned: the stream did not pass its recount in time, or a rebuild took its place');
      verifyGaveUpAt = Date.now();
      return null;
    }

    const differences = compareSyncCounters(stored, counted, fence.close());
    if (differences.length > 0) await rebuildSyncCounters('wrong_counters', { corrections: differences });
    await completeSyncCounterRequest(cdcDb, 'verify');
    log.info('Sync counters verified', { channels: counted.size, differences: differences.length });
    return differences;
  } catch (error) {
    log.warn('Verify failed', { err: error });
    verifyGaveUpAt = Date.now();
    return null;
  } finally {
    clearTimeout(timer);
    if (fence.id === fenceId) fence.close();
    operations -= 1;
  }
}

/** Loads sync counter generation and open fence state at startup. */
export async function loadSyncState(): Promise<void> {
  const [state] = await cdcDb.select().from(syncStateTable).where(eq(syncStateTable.id, syncStateId));
  replicationState.generation = state?.generation ?? 1;
  fenceLeftOpen = Boolean(state?.fence);
  syncStateLoaded = true;
}

/** Ensures `sync_state` is loaded if the startup load failed, to detect interrupted rebuilds. */
export async function loadSyncStateIfMissing(): Promise<void> {
  if (!syncStateLoaded) await loadSyncState();
}

/** True if the previous CDC process exited before its rebuild fence closed. */
export function rebuildWasInterrupted(): boolean {
  return fenceLeftOpen;
}

/** Finds full-reset preconditions; `lastActivityAt` is null on an empty database. */
export async function findResetState(): Promise<{ lastActivityAt: string | null; countersAreLost: boolean }> {
  const result = await cdcDb.execute<{ has_counters: boolean; last_activity_at: string | null }>(
    sql`SELECT EXISTS (SELECT 1 FROM ${channelCountersTable}) AS has_counters,
               (SELECT max(${activitiesTable.createdAt})::text FROM ${activitiesTable}) AS last_activity_at`,
  );
  const { has_counters, last_activity_at } = result.rows[0];
  const lastActivityAt = last_activity_at === null ? null : toIsoTimestamp(last_activity_at);
  return { lastActivityAt, countersAreLost: lastActivityAt !== null && !has_counters };
}

function nextVerifyAt(now = Date.now()): number {
  const next = new Date(now);
  next.setUTCHours(verifyHourUtc, 0, 0, 0);
  if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime();
}

let dailyVerifyAt = nextVerifyAt();

let scheduleTimer: NodeJS.Timeout | null = null;

/** Polls for daily verify and requested sync counter operations. */
export async function processSyncCounterRequests(): Promise<void> {
  if (Date.now() >= dailyVerifyAt) {
    await requestSyncCounters(cdcDb, 'verify', { unlessRequested: true });
    dailyVerifyAt = nextVerifyAt();
  }

  const requested = await findSyncCounterRequest(cdcDb);
  // Skip when unsubscribed (reconnect loop handles resets) or another counter operation is active.
  if (!requested || operations > 0 || !replicationState.subscribed) return;

  if (requested === 'rebuild') return rebuildSyncCounters('requested');
  // Throttle retries after a failed or timed-out verify.
  if (Date.now() - verifyGaveUpAt < verifyRetryMs) return;
  await verifySyncCounters();
}

/** Starts polling for sync counter verify/rebuild requests and daily verification. */
export function startCounterVerifySchedule(): void {
  if (scheduleTimer) return;
  scheduleTimer = setInterval(() => {
    void processSyncCounterRequests().catch((error) => log.warn('Sync counters schedule failed', { err: error }));
  }, requestPollMs);
  scheduleTimer.unref?.();
}

/** Stops request polling; any in-flight operation finishes normally. */
export function stopCounterVerifySchedule(): void {
  if (scheduleTimer) clearInterval(scheduleTimer);
  scheduleTimer = null;
}
