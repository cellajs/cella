// review:unreviewed

import { getTableName, sql } from 'drizzle-orm';
import { chunks } from 'shared/utils/chunks';
import { frontierPrefix, lastMovePrefix } from '#/modules/entities/counter-keys';
import type { Executor } from '../lib/db';
import { log } from '../lib/pino';
import type { CounterDeltas } from '../types';
import type { FlushDeltaPlan } from './plan-flush-deltas';

/** Rows per sequencing statement (two array parameters: ids and seq values). */
const sequenceChunkSize = 5000;

/** Upserts counter deltas via `apply_flush_deltas` and returns updated counter rows by channel id. */
async function applyCounterDeltas(db: Executor, deltasByKey: CounterDeltas): Promise<CounterDeltas> {
  const entries = [...deltasByKey].filter(([, deltas]) => Object.keys(deltas).length > 0);
  if (entries.length === 0) return new Map();

  // `jsonb_each` emits keys in deterministic order; EXCLUDED holds deltas merged onto an empty row.
  const result = await db.execute<{ channel_id: string; counts: Record<string, number> }>(sql`
    INSERT INTO channel_counters (channel_id, counts)
    SELECT key::uuid, apply_flush_deltas('{}'::jsonb, value) FROM jsonb_each(${JSON.stringify(Object.fromEntries(entries))}::jsonb)
    ON CONFLICT (channel_id) DO UPDATE SET
      counts = apply_flush_deltas(channel_counters.counts, EXCLUDED.counts)
    RETURNING channel_id, counts
  `);
  return new Map(result.rows.map((row) => [row.channel_id, row.counts]));
}

/**
 * Applies a flush delta plan and writes organization `seq` values, locking product rows in id order.
 * @returns Updated counter rows by channel id.
 */
export async function applyFlushDeltas(plan: FlushDeltaPlan, db: Executor): Promise<CounterDeltas> {
  const { organizationSequenceGroups, countDeltasByChannelId } = plan;

  // Reserve org sequence ranges, advance frontiers and last moves, and apply channel count deltas in one UPSERT.
  const deltas: CounterDeltas = new Map(countDeltasByChannelId);
  for (const { orgKey, changes } of organizationSequenceGroups) {
    // Offset in the reserved range of each type's last change and last move; SQL adds the range base.
    const seqOffsets: Record<string, number> = {};
    for (const [i, { result }] of changes.entries()) {
      seqOffsets[`${frontierPrefix}${result.tableMeta.type}`] = i + 1;
      if (result.movedFrom) seqOffsets[`${lastMovePrefix}${result.tableMeta.type}`] = i + 1;
    }
    deltas.set(orgKey, { ...countDeltasByChannelId.get(orgKey), ...seqOffsets, sequence: changes.length });
  }
  const written = await applyCounterDeltas(db, deltas);

  // Latest seq per row and table; a row updated multiple times in one flush is written once.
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
      // Lock rows in id order before updating to avoid deadlocks with API writes.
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
