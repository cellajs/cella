// review:reviewed by:flipvanhaaren (2026-12-13, 2f576890)

import pg from 'pg';
import { appConfig, hierarchy } from 'shared';
import { sleep } from 'shared/utils/sleep';
import { createPgConnection } from '#/db/create-pg-connection';
import { awaitSyncCounterResult, requestSyncCounters } from '#/modules/entities/sync-requests';
import { dbUrl } from './config';
import { benchOrgId } from './seeds/ids';

/** CDC's record of the bench organization's writes, its product activities and its counters, beside the server's running totals. */
export interface PipelineSnapshot {
  activities: number;
  counts: Record<string, number>;
  /** Transactions this database committed, reads among them, whoever ran them. */
  transactions: number;
  walBytes: number;
}

const cdcEnabled = appConfig.services.cdc.enabled !== false;

/** Consecutive readings without replication lag, 100 ms apart, before CDC counts as caught up. */
const caughtUpReadings = 3;

async function readSnapshot(pool: pg.Pool): Promise<PipelineSnapshot> {
  const activities = await pool.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM activities WHERE organization_id = $1 AND entity_type = ANY($2)',
    [benchOrgId, hierarchy.productTypes],
  );
  const counters = await pool.query<{ counts: Record<string, number> }>('SELECT counts FROM channel_counters WHERE channel_id = $1', [benchOrgId]);
  const totals = await pool.query<{ transactions: number; walBytes: number }>(
    `SELECT xact_commit::float8 AS transactions, pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')::float8 AS "walBytes"
     FROM pg_stat_database WHERE datname = current_database()`,
  );
  return { activities: activities.rows[0].total, counts: counters.rows.at(0)?.counts ?? {}, ...totals.rows[0] };
}

/** WAL bytes CDC has not confirmed; a confirmed position means CDC processed everything up to it. */
async function readReplicationLag(pool: pg.Pool): Promise<number> {
  const { rows } = await pool.query<{ lag: string }>(
    `SELECT coalesce(max(pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)), 0)::bigint AS lag
     FROM pg_replication_slots WHERE slot_type = 'logical' AND database = current_database()`,
  );
  return Number(rows[0].lag);
}

/**
 * Waits until CDC has no replication lag and, when `expectedActivities` is given, has recorded that many activities.
 * @returns `caughtUpMs`: how long CDC still needed, null when it did not catch up within `timeoutMs`, 0 without CDC.
 */
export async function settlePipeline(
  expectedActivities?: number,
  timeoutMs = 60_000,
): Promise<{ snapshot: PipelineSnapshot | null; caughtUpMs: number | null }> {
  if (!cdcEnabled) return { snapshot: null, caughtUpMs: 0 };

  const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
  try {
    const started = Date.now();
    let caughtUpAt = started;
    let recordedAt: number | null = null;
    let readings = 0;
    while (Date.now() - started < timeoutMs) {
      const lag = await readReplicationLag(pool);
      const snapshot = await readSnapshot(pool);
      const recorded = expectedActivities === undefined || snapshot.activities >= expectedActivities;
      // CDC acknowledges its own last writes on its status timer, seconds after it recorded the activities.
      if (!recorded || expectedActivities === undefined) recordedAt = null;
      else recordedAt ??= Date.now();
      const reached = lag === 0 && recorded;
      if (!reached) readings = 0;
      else if (readings++ === 0) caughtUpAt = Date.now();
      if (readings >= caughtUpReadings) return { snapshot, caughtUpMs: (recordedAt ?? caughtUpAt) - started };
      await sleep(100);
    }
    return { snapshot: await readSnapshot(pool), caughtUpMs: null };
  } finally {
    await pool.end();
  }
}

/** Lists how CDC's record of a run differs from the scenario's `bench.rows_*` counters; unset counters are skipped. */
export function pipelineFindings(before: PipelineSnapshot, after: PipelineSnapshot, counters: Record<string, number>): string[] {
  const findings: string[] = [];

  const written = counters['bench.rows_written'];
  const recorded = after.activities - before.activities;
  if (written !== undefined && recorded !== written) findings.push(`${written} rows were written, CDC recorded ${recorded} activities`);

  const types = new Set(Object.keys(counters).flatMap((name) => /^bench\.rows_(?:created|deleted)\.(.+)$/.exec(name)?.[1] ?? []));
  for (const type of types) {
    const key = `e:c:${type}`;
    const expected = (before.counts[key] ?? 0) + (counters[`bench.rows_created.${type}`] ?? 0) - (counters[`bench.rows_deleted.${type}`] ?? 0);
    const counted = after.counts[key] ?? 0;
    if (counted !== expected) findings.push(`the ${type} count should be ${expected}, the counter says ${counted}`);
  }
  return findings;
}

/** What each written row cost the database between two snapshots; the settle's own queries count among the transactions. */
export const costPerRow = (before: PipelineSnapshot, after: PipelineSnapshot, written: number) => ({
  transactions: ((after.transactions - before.transactions) / written).toFixed(1),
  walKb: ((after.walBytes - before.walBytes) / written / 1024).toFixed(1),
});

/**
 * Asks CDC to verify its sync counters against the tables, like `pnpm sync verify` does, and waits for its response.
 * @returns Findings for the run, empty when the sync counters were right; no response is a finding too.
 */
export async function syncCounterFindings(waitSeconds = 60): Promise<string[]> {
  if (!cdcEnabled) return [];

  const db = createPgConnection(dbUrl, { max: 1 });
  try {
    const since = await requestSyncCounters(db, 'verify');
    const { responded, differences } = await awaitSyncCounterResult(db, 'verify', since, waitSeconds);
    if (!responded) return [`CDC did not verify its sync counters within ${waitSeconds} s`];
    if (differences.length === 0) return [];
    return [
      `${differences.length} counter(s) differed from the tables, and CDC rebuilt its sync counters`,
      ...differences.slice(0, 5).map(({ channelId, key, stored, counted }) => `${key} of ${channelId} held ${stored}, the tables give ${counted}`),
    ];
  } finally {
    await db.$client.end();
  }
}
