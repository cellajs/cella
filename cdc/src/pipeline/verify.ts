// review:unreviewed

import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '#/db/create-connection';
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
import { replicationState } from '../lib/replication-state';
import { replicationStatus } from '../lib/replication-status';
import { sendHealthReport } from '../network/health-reporter';
import type { CounterDeltas } from '../types';
import { runBetweenFlushes } from './collect-message';

const { countTimeoutMs, verifyTimeoutMs, verifyRetryMs, verifyHourUtc, requestPollMs } = resourceLimits.books;

type InsertIncidentModel = typeof syncIncidentsTable.$inferInsert;

type IncidentReason = InsertIncidentModel['reason'];

type IncidentDetails = Pick<
  InsertIncidentModel,
  'positionFrom' | 'error' | 'xid' | 'discardedChanges' | 'corrections' | 'unrecordedFrom' | 'unrecordedUntil'
>;

/**
 * Compares stored counters with a snapshot count from the tables; a forward-only counter may be ahead, never behind.
 * @returns One difference per key that is wrong; empty when the books are right.
 */
export function compareSyncCounters(stored: CounterDeltas, counted: CounterDeltas, alreadyCounted: CounterDeltas): SyncCorrection[] {
  const differences: SyncCorrection[] = [];
  for (const [channelKey, countedCounts] of counted) {
    const storedCounts = stored.get(channelKey) ?? {};
    const seenCounts = alreadyCounted.get(channelKey) ?? {};
    for (const key of new Set([...Object.keys(countedCounts), ...Object.keys(storedCounts)])) {
      const countedValue = Number(countedCounts[key] ?? 0);
      if (isForwardOnlyCounterKey(key)) {
        const storedValue = Number(storedCounts[key] ?? 0);
        if (countedValue > storedValue) differences.push({ channelKey, key, stored: storedValue, counted: countedValue });
      } else if (isPlainCountKey(key)) {
        const expected = Number(storedCounts[key] ?? 0) + (seenCounts[key] ?? 0);
        if (expected !== countedValue) differences.push({ channelKey, key, stored: expected, counted: countedValue });
      }
    }
  }
  return differences;
}

async function readStoredCounters(db: Executor): Promise<CounterDeltas> {
  const rows = await db.execute<{ channel_key: string; counts: Record<string, number> }>(sql`SELECT channel_key, counts FROM channel_counters`);
  return new Map(rows.rows.map((row) => [row.channel_key, row.counts]));
}

/**
 * The first query fixes the recount's snapshot, and the message that tells the stream it passed follows right after it.
 * The message is written outside the transaction: it is in the WAL at once, whatever becomes of the count.
 * @returns The snapshot, as `pg_current_snapshot()` gives it.
 */
async function openRecount(tx: Tx, fenceId: string, timeoutMs: number): Promise<string> {
  const { snapshot } = (await tx.execute<{ snapshot: string }>(sql`SELECT pg_current_snapshot()::text AS snapshot`)).rows[0];
  await cdcDb.execute(sql`SELECT pg_logical_emit_message(false, ${fenceMessagePrefix}, ${fenceId})`);
  await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${timeoutMs}`));
  return snapshot;
}

/** Never below the clock in minutes: a database restored from a backup must not reuse a generation a client holds. */
const nextGeneration = sql`GREATEST(${syncStateTable.generation} + 1, floor(extract(epoch FROM now()) / 60)::int)`;

/**
 * Runs in the transaction that replaces the books: they never change without the next generation and an incident.
 * @returns The new generation.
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

/** A new database's first slot too: it holds no activity, and lost none. */
const isExpectedRebuild = (reason: IncidentReason, details: IncidentDetails): boolean =>
  reason === 'requested' ||
  (reason === 'lost_slot' && !details.unrecordedFrom) ||
  (reason === 'bulk_write' && !details.error?.startsWith('oversized:'));

/** Runs after the rebuild commits: health carries the new generation to the API at once. */
function reportRebuild(reason: IncidentReason, generation: number, details: IncidentDetails): void {
  replicationState.generation = generation;
  sendHealthReport();
  log[isExpectedRebuild(reason, details) ? 'info' : 'error']('Sync books rebuilt from the tables: clients refetch', {
    reason,
    generation,
    ...details,
    corrections: details.corrections?.slice(0, 20),
    correctionCount: details.corrections?.length ?? 0,
  });
}

/** The schedule starts a verify or rebuild only at zero: a requested rebuild never opens its fence over a verify's. */
let operations = 0;

/** A rebuild's fence was in `sync_state` at start: the previous process ended before the stream passed that rebuild. */
let fenceLeftOpen = false;

let syncStateRead = false;

/** Epoch ms of the last verify that gave no answer: it timed out, failed, or its rebuild failed. */
let verifyGaveUpAt = 0;

/** A fence another rebuild took over is left for that rebuild to close. */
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
 * Replaces the books with a recount from the tables between two flushes, and every client refetches.
 * The counters, fence, incident and next generation commit together: a process that dies leaves all of them or none.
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
          // Any rebuild answers a rebuild request; a verify request stays unless a later rebuild request replaced it.
          await completeSyncCounterRequest(tx, 'rebuild');
          return next;
        },
        { isolationLevel: 'repeatable read' },
      );
      // Still between two flushes: the next flush already leaves out what the recount saw.
      fence.open('rebuild', snapshot, fenceId);
      closeFenceWhenPassed(fenceId);
      return committed;
    });

    reportRebuild(reason, generation, details);
    fenceLeftOpen = false;
    // Only a new slot starts past the failing position; after another rebuild the failing change is read again.
    if (reason === 'lost_slot') replicationState.clearFailure();
  } finally {
    operations -= 1;
  }
}

/**
 * Checks the books against the tables while CDC reads on; a verify that finds them right writes only its answer.
 * @returns The differences found (empty when the books were right), or null when it could not run or finish.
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
    if (differences.length > 0) await rebuildSyncCounters('wrong_books', { corrections: differences });
    await completeSyncCounterRequest(cdcDb, 'verify');
    log.info('Sync books verified', { channels: counted.size, differences: differences.length });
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

/** At start, reads the generation that health reports and whether a rebuild's fence was left open. */
export async function readSyncState(): Promise<void> {
  const [state] = await cdcDb.select().from(syncStateTable).where(eq(syncStateTable.id, syncStateId));
  replicationState.generation = state?.generation ?? 1;
  fenceLeftOpen = Boolean(state?.fence);
  syncStateRead = true;
}

/** Reads the sync state if the read at start failed: without that state an interrupted rebuild goes unnoticed. */
export async function readSyncStateIfMissing(): Promise<void> {
  if (!syncStateRead) await readSyncState();
}

/** Whether the previous process ended inside a rebuild's fence: the changes that fence covered would count twice. */
export function rebuildWasInterrupted(): boolean {
  return fenceLeftOpen;
}

/** Lost-case facts in one query; `lastActivityAt` is the newest activity, null on a database without a history. */
export async function readResetState(): Promise<{ lastActivityAt: string | null; countersAreLost: boolean }> {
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

/** One schedule poll; the daily verify is written as a request, which stays until a later poll can run it. */
export async function processSyncCounterRequests(): Promise<void> {
  if (Date.now() >= dailyVerifyAt) {
    await requestSyncCounters(cdcDb, 'verify', { unlessRequested: true });
    dailyVerifyAt = nextVerifyAt();
  }

  const requested = await findSyncCounterRequest(cdcDb);
  // Between two subscriptions the loop settles the books itself.
  // Checked after the read, with nothing awaited before the start: one books operation runs at a time.
  if (!requested || operations > 0 || !replicationState.subscribed) return;

  if (requested === 'rebuild') return rebuildSyncCounters('requested');
  // A verify that gave no answer stays requested and waits: a recount that cannot finish must not run back to back.
  if (Date.now() - verifyGaveUpAt < verifyRetryMs) return;
  await verifySyncCounters();
}

/** Starts polling for books requests from `pnpm sync verify`, `pnpm sync rebuild`, a seed or the daily verify. */
export function startCounterVerifySchedule(): void {
  if (scheduleTimer) return;
  scheduleTimer = setInterval(() => {
    void processSyncCounterRequests().catch((error) => log.warn('Sync books schedule failed', { err: error }));
  }, requestPollMs);
  scheduleTimer.unref?.();
}

/** Stops polling; a running verify or rebuild is left to finish. */
export function stopCounterVerifySchedule(): void {
  if (scheduleTimer) clearInterval(scheduleTimer);
  scheduleTimer = null;
}
