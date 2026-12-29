// review:unreviewed

import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '#/db/create-pg-connection';
import { isDatabaseUnavailable } from '#/db/driver-client';
import { toIsoTimestamp } from '#/db/utils/timestamp-columns';
import { activitiesTable } from '#/modules/activities/activities-db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { isForwardOnlyCounterKey, isPlainCountKey } from '#/modules/entities/counter-keys';
import { computeChannelCounters, findOrganizationIdsOfChannels, recountChannelCounters, writeGeneration } from '#/modules/entities/counters-queries';
import { clearSyncCounterRequest, completeSyncCounterRequest, findSyncCounterRequest, requestSyncCounters } from '#/modules/entities/sync-requests';
import { type SyncCorrection, type SyncFence, syncIncidentsTable, syncStateId, syncStateTable } from '#/modules/entities/sync-state-db';
import { resourceLimits } from '../constants';
import { cdcDb, type Executor, recountDb } from '../lib/db';
import { fence, fenceMessagePrefix } from '../lib/fence';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { sendHealthReport } from '../network/health-reporter';
import type { CounterDeltas } from '../types';
import { runBetweenFlushes } from './collect-message';
import { sendRebuiltEvents } from './send-named-events';

const { countTimeoutMs, verifyTimeoutMs, maxListedOrganizations, verifyHourUtc, requestPollMs } = resourceLimits.syncCounters;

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
 * Gives the covered organizations the next generation, and records the incident and the fence, inside the rebuild transaction.
 * @returns New sync counter generation.
 */
async function writeRebuild(tx: Tx, kept: SyncFence, reason: IncidentReason, details: IncidentDetails): Promise<number> {
  const { organizationIds } = kept;
  await tx.insert(syncStateTable).values({ id: syncStateId }).onConflictDoNothing();
  const [{ generation }] = await tx
    .update(syncStateTable)
    .set({ generation: nextGeneration, fence: kept })
    .where(eq(syncStateTable.id, syncStateId))
    .returning({ generation: syncStateTable.generation });
  await writeGeneration({ var: { db: tx } }, organizationIds, generation);
  await tx.insert(syncIncidentsTable).values({ reason, ...details, organizationIds, generation });
  return generation;
}

/** True for expected rebuilds (explicit request, initial slot, declared bulk write, or one that a CDC stop interrupted). */
const isExpectedRebuild = (reason: IncidentReason, details: IncidentDetails): boolean =>
  reason === 'requested' ||
  reason === 'interrupted' ||
  (reason === 'lost_slot' && !details.unrecordedFrom) ||
  (reason === 'bulk_write' && !details.error?.startsWith('oversized:'));

/** Updates runtime generation, sends an immediate health report and the monitor's events, and logs rebuild details. */
function reportRebuild(reason: IncidentReason, organizationIds: string[] | null, generation: number, details: IncidentDetails): void {
  replicationState.generation = generation;
  sendHealthReport();
  sendRebuiltEvents(reason, organizationIds);
  const expected = isExpectedRebuild(reason, details);
  log[expected ? 'info' : 'error']('Sync counters rebuilt from the tables: clients refetch', {
    reason,
    ...(organizationIds?.length === 1 && { organizationId: organizationIds[0] }),
    organizationIds: organizationIds ?? 'all',
    generation,
    ...details,
    // A monitor opens one issue per type and message: neither may hold an id or a number.
    ...(!expected && { 'exception.type': 'SyncRebuild', 'exception.message': reason }),
    corrections: details.corrections?.slice(0, 20),
    correctionCount: details.corrections?.length ?? 0,
  });
}

/** Rebuilds running or waiting for a flush to end: no verify and no requested rebuild starts beside one. */
let rebuilds = 0;

/** True while a verify counts: a rebuild that starts meanwhile replaces its fence, and the verify ends without a result. */
let verifying = false;

/** Clears `sync_state.fence` and closes the rebuild fence once the stream passes it. */
function closeFenceWhenPassed(fenceId: string): void {
  void fence
    .whenPassed()
    .then(async (passed) => {
      if (!passed) return;
      // The stored fence goes first: one this process no longer holds open reads as an interrupted rebuild.
      await cdcDb
        .update(syncStateTable)
        .set({ fence: null })
        .where(and(eq(syncStateTable.id, syncStateId), sql`${syncStateTable.fence}->>'id' = ${fenceId}`));
      log.info('The stream has passed the rebuild: every change counts again');
    })
    .catch((error) => log.warn('Could not clear the rebuild fence', { err: error }))
    .finally(() => {
      if (fence.id === fenceId) fence.close();
    });
}

/**
 * The organizations a rebuild covers: with those of a rebuild the stream has not passed, whose fence it replaces.
 * @returns Null for every organization, also when the list is too long to count by id.
 */
function coveredOrganizationIds(organizationIds: string[] | null): string[] | null {
  const open = fence.rebuiltOrganizationIds;
  if (!organizationIds || !open) return null;
  const covered = [...new Set([...open, ...organizationIds])];
  return covered.length > maxListedOrganizations ? null : covered;
}

/**
 * Rebuilds the sync counters of the organizations from tables between flushes and gives them a new generation, on which their clients refetch.
 * Commits counters, fence, incident, and generation atomically.
 * @param organizationIds - The organizations to rebuild; null rebuilds every organization.
 */
export async function rebuildSyncCounters(reason: IncidentReason, organizationIds: string[] | null, details: IncidentDetails = {}): Promise<void> {
  rebuilds += 1;
  try {
    const fenceId = randomUUID();
    const { covered, generation } = await runBetweenFlushes(async () => {
      const covered = coveredOrganizationIds(organizationIds);
      let snapshot = '';
      const generation = await recountDb.transaction(
        async (tx) => {
          // Locked ahead of the snapshot: a request written during the count would fail the rebuild at its end.
          await tx.execute(sql`LOCK TABLE ${syncStateTable} IN SHARE ROW EXCLUSIVE MODE`);
          snapshot = await openRecount(tx, fenceId, countTimeoutMs);
          await recountChannelCounters({ var: { db: tx } }, covered);
          const next = await writeRebuild(tx, { id: fenceId, organizationIds: covered }, reason, details);
          // A pending rebuild request asks for every organization, and marks a lost slot whose rebuild did not commit.
          if (!covered) await completeSyncCounterRequest(tx, 'rebuild');
          return next;
        },
        { isolationLevel: 'repeatable read' },
      );
      // Open fence before releasing the flush lock; subsequent flushes exclude changes the recount saw.
      fence.open('rebuild', snapshot, fenceId, covered);
      closeFenceWhenPassed(fenceId);
      return { covered, generation };
    });

    reportRebuild(reason, covered, generation, details);
    // Only a new slot advances past a failing LSN; other rebuilds still replay the failing change.
    if (reason === 'lost_slot') replicationState.clearFailure();
  } catch (error) {
    // The commit may have passed with its response lost: the next subscription compares the stored fence with the open one.
    if (isDatabaseUnavailable(error)) void replicationState.client?.stop();
    throw error;
  } finally {
    rebuilds -= 1;
  }
}

/**
 * Verifies the sync counters of every organization against tables while replication runs; rebuilds the organizations with a mismatch.
 * A verify that does not finish gives up its request: the next one runs at night.
 * @returns Differences found (empty when matching), or null if skipped or not finished.
 */
export async function verifySyncCounters(): Promise<SyncCorrection[] | null> {
  if (verifying || rebuilds > 0 || fence.mode || !replicationState.subscribed) return null;
  verifying = true;
  const fenceId = randomUUID();
  let stored: CounterDeltas = new Map();
  let counted: CounterDeltas = new Map();
  let counting: Promise<void> = Promise.resolve();
  let timer: NodeJS.Timeout | undefined;

  try {
    await runBetweenFlushes(
      () =>
        new Promise<void>((taken, failed) => {
          counting = recountDb.transaction(
            async (tx) => {
              const snapshot = await openRecount(tx, fenceId, verifyTimeoutMs);
              fence.open('verify', snapshot, fenceId, null);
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
    if (fence.id !== fenceId) {
      log.info('A rebuild took the place of the verify: the next one runs at night');
      await clearSyncCounterRequest(cdcDb, 'verify');
      return null;
    }
    if (!passed) throw new Error('The stream did not pass its recount in time');

    const differences = compareSyncCounters(stored, counted, fence.close());
    // A channel removed since the count has no organization to rebuild.
    const channelIds = [...new Set(differences.map(({ channelId }) => channelId))];
    const organizationIds = channelIds.length > 0 ? await findOrganizationIdsOfChannels({ var: { db: cdcDb } }, channelIds) : [];
    if (organizationIds.length > 0) await rebuildSyncCounters('wrong_counters', organizationIds, { corrections: differences });
    await completeSyncCounterRequest(cdcDb, 'verify');
    log.info('Sync counters verified', { channels: counted.size, differences: differences.length });
    return differences;
  } catch (error) {
    log.error('Verify did not finish: the next one runs at night', { err: error });
    await clearSyncCounterRequest(cdcDb, 'verify').catch((clearError) => log.warn('Could not clear the verify request', { err: clearError }));
    return null;
  } finally {
    clearTimeout(timer);
    if (fence.id === fenceId) fence.close();
    // Past its time limit the count may still hold a connection: no other verify starts beside it.
    await counting.catch(() => undefined);
    verifying = false;
  }
}

/**
 * Loads the last generation given out, which the health report carries.
 * @returns The stored fence of a rebuild this process does not hold open, or null: its changes were not judged by that fence.
 */
export async function loadSyncState(): Promise<SyncFence | null> {
  const [state] = await cdcDb.select().from(syncStateTable).where(eq(syncStateTable.id, syncStateId));
  replicationState.generation = state?.generation ?? 1;
  // Reported ahead of a rebuild: the API takes its first number as held, and ends streams on a higher one.
  sendHealthReport();
  if (!state?.fence || state.fence.id === fence.id) return null;
  const { id, organizationIds } = state.fence;
  // A fence stored by a release that rebuilt every organization has no list.
  return { id, organizationIds: Array.isArray(organizationIds) ? organizationIds : null };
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
  // Skip when unsubscribed (reconnect loop handles resets) or a rebuild is active.
  if (!requested || rebuilds > 0 || !replicationState.subscribed) return;

  if (requested === 'rebuild') return rebuildSyncCounters('requested', null);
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
