// review:unreviewed

import { getTableName, sql } from 'drizzle-orm';
import { chunks } from 'shared/utils/chunks';
import { frontierPrefix } from '#/modules/entities/counter-keys';
import type { Executor } from '../lib/db';
import { log } from '../lib/pino';
import type { CounterDeltas } from '../types';
import { type FlushDeltaPlan, mergeDelta } from './plan-flush-deltas';

/** Rows per sequencing statement: two bind parameters each, far below the protocol's 65,535. */
const sequenceChunkSize = 5000;

/**
 * Upserts the counter rows of `deltasByKey` in one statement and returns each as it left them, by channel key.
 * `apply_count_deltas` max-merges the keys `isMaxMergeKey` names and adds the rest.
 */
async function applyCounterDeltas(db: Executor, deltasByKey: CounterDeltas): Promise<CounterDeltas> {
  const entries = [...deltasByKey].filter(([, deltas]) => Object.keys(deltas).length > 0);
  if (entries.length === 0) return new Map();

  // `jsonb_each` gives the keys in one fixed order, and EXCLUDED holds a channel's deltas merged into an empty row.
  const result = await db.execute<{ channel_key: string; counts: Record<string, number> }>(sql`
    INSERT INTO channel_counters (channel_key, counts, updated_at)
    SELECT key, apply_count_deltas('{}'::jsonb, value), NOW() FROM jsonb_each(${JSON.stringify(Object.fromEntries(entries))}::jsonb)
    ON CONFLICT (channel_key) DO UPDATE SET
      counts = apply_count_deltas(channel_counters.counts, EXCLUDED.counts),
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

  /** The last seq of each row by table: a row changed twice in one flush is sequenced once, with its newest position. */
  const lastSeqByTable = new Map<string, Map<string, number>>();
  /** Organizations' `e:f:` deltas and the other channels' count deltas, by channel. */
  const phase2Deltas: CounterDeltas = new Map();

  // Phase 1: one UPSERT reserves every organization's sequence range and carries its own count deltas, which never hold a `sequence` key.
  const phase1Deltas: CounterDeltas = new Map(
    organizationSequenceGroups.map(({ orgKey, changes }) => [orgKey, { ...countDeltasByChannelKey.get(orgKey), sequence: changes.length }]),
  );
  const written = await applyCounterDeltas(db, phase1Deltas);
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

      mergeDelta(phase2Deltas, group.orgKey, { [`${frontierPrefix}${tableMeta.type}`]: seq });
    }

    log.trace('Organization sequence written', { orgKey: group.orgKey, count, baseSeq: baseSeq + 1, highSeq });
  }

  // Phase 2: one UPSERT of the frontiers and the remaining counts, then the sequence values on the product rows.
  for (const [channelKey, deltas] of countDeltasByChannelKey) {
    if (phase1Deltas.has(channelKey)) continue;
    mergeDelta(phase2Deltas, channelKey, deltas);
  }
  for (const [channelKey, counts] of await applyCounterDeltas(db, phase2Deltas)) written.set(channelKey, counts);

  for (const [tableName, rows] of lastSeqByTable) {
    const ids = [...rows.keys()].sort();
    for (const chunk of chunks(ids, sequenceChunkSize)) {
      // The rows are locked in id order first: an UPDATE joined to a VALUES list locks in no fixed order.
      const idList = sql.join(
        chunk.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
      await db.execute(sql`SELECT 1 FROM ${sql.identifier(tableName)} WHERE id IN (${idList}) ORDER BY id FOR NO KEY UPDATE`);
      const valuesList = chunk.map((id) => sql`(${id}::uuid, ${rows.get(id)}::bigint)`);
      await db.execute(sql`
        UPDATE ${sql.identifier(tableName)} AS t
        SET seq = v.seq
        FROM (VALUES ${sql.join(valuesList, sql`, `)}) AS v(id, seq)
        WHERE t.id = v.id
      `);
    }
  }
  return written;
}
