// review:unreviewed

import { getTableName, sql } from 'drizzle-orm';
import { chunks } from 'shared/utils/chunks';
import { frontierPrefix } from '#/modules/entities/counter-keys';
import type { Executor } from '../lib/db';
import { log } from '../lib/pino';
import type { CounterDeltas } from '../types';
import type { FlushDeltaPlan } from './plan-flush-deltas';

/** Rows per sequencing statement, which binds their ids and positions as two arrays. */
const sequenceChunkSize = 5000;

/**
 * Upserts the counter rows of `deltasByKey` in one statement and returns each as it left them, by channel key.
 * `apply_flush_deltas` adds a count, keeps the later activity time and reads a frontier as a position in the reserved range.
 */
async function applyCounterDeltas(db: Executor, deltasByKey: CounterDeltas): Promise<CounterDeltas> {
  const entries = [...deltasByKey].filter(([, deltas]) => Object.keys(deltas).length > 0);
  if (entries.length === 0) return new Map();

  // `jsonb_each` gives the keys in one fixed order, and EXCLUDED holds a channel's deltas merged into an empty row.
  const result = await db.execute<{ channel_key: string; counts: Record<string, number> }>(sql`
    INSERT INTO channel_counters (channel_key, counts, updated_at)
    SELECT key, apply_flush_deltas('{}'::jsonb, value), NOW() FROM jsonb_each(${JSON.stringify(Object.fromEntries(entries))}::jsonb)
    ON CONFLICT (channel_key) DO UPDATE SET
      counts = apply_flush_deltas(channel_counters.counts, EXCLUDED.counts),
      updated_at = NOW()
    RETURNING channel_key, counts
  `);
  return new Map(result.rows.map((row) => [row.channel_key, row.counts]));
}

/**
 * Applies a delta plan in the flush's transaction and sequences eligible changes with their organization's sequence.
 * Locks each table's product rows in id order, as API writes do; the API never writes a channel counter row.
 * @returns The counter row of each channel the plan wrote, as the flush left it.
 */
export async function applyFlushDeltas(plan: FlushDeltaPlan, db: Executor): Promise<CounterDeltas> {
  const { organizationSequenceGroups, countDeltasByChannelKey } = plan;

  // One UPSERT reserves each organization's sequence range, moves its frontiers and carries every channel's count deltas.
  const deltas: CounterDeltas = new Map(countDeltasByChannelKey);
  for (const { orgKey, changes } of organizationSequenceGroups) {
    // A type's frontier is the position of its last change in the range: the database adds the sequence the range starts from.
    const frontiers = Object.fromEntries(changes.map(({ result }, i) => [`${frontierPrefix}${result.tableMeta.type}`, i + 1]));
    deltas.set(orgKey, { ...countDeltasByChannelKey.get(orgKey), ...frontiers, sequence: changes.length });
  }
  const written = await applyCounterDeltas(db, deltas);

  /** The last seq of each row by table: a row changed twice in one flush is sequenced once, with its newest position. */
  const lastSeqByTable = new Map<string, Map<string, number>>();
  for (const group of organizationSequenceGroups) {
    const count = group.changes.length;
    const highSeq = written.get(group.orgKey)?.sequence;
    if (highSeq === undefined) throw new Error(`No sequence reserved for organization ${group.orgKey}`);
    const baseSeq = highSeq - count;

    for (let i = 0; i < count; i++) {
      const seq = baseSeq + i + 1;
      const { tableMeta, rowData } = group.changes[i].result;
      group.changes[i].seq = seq;
      const tableName = getTableName(tableMeta.table);
      const rows = lastSeqByTable.get(tableName) ?? new Map<string, number>();
      rows.set(rowData.id, seq);
      lastSeqByTable.set(tableName, rows);
    }

    log.trace('Organization sequence written', { orgKey: group.orgKey, count, baseSeq: baseSeq + 1, highSeq });
  }

  for (const [tableName, rows] of lastSeqByTable) {
    const ids = [...rows.keys()].sort();
    for (const chunk of chunks(ids, sequenceChunkSize)) {
      const table = sql.identifier(tableName);
      // `locked` takes the rows in id order before the update writes them: an UPDATE joined to a list locks in no fixed order.
      await db.execute(sql`
        WITH locked AS (
          SELECT r.id, v.seq FROM unnest(${sql.param(chunk)}::uuid[], ${sql.param(chunk.map((id) => rows.get(id)))}::bigint[]) AS v(id, seq)
          JOIN ${table} AS r ON r.id = v.id
          ORDER BY r.id FOR NO KEY UPDATE OF r
        )
        UPDATE ${table} AS t
        SET seq = locked.seq
        FROM locked
        WHERE t.id = locked.id
      `);
    }
  }
  return written;
}
