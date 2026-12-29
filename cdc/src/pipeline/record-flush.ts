// review:unreviewed

import { type Link, TraceFlags } from '@opentelemetry/api';
import { sql } from 'drizzle-orm';
import { hierarchy, type ProductEntityType } from 'shared';
import { chunks } from 'shared/utils/chunks';
import { type ActivityModel, activitiesTable } from '#/modules/activities/activities-db';
import { stripEmbeddingReferences } from '../embeddings/embedding-strip';
import { actId, generateActivityId, type ProductRow, sendMessageToApi, sendProductMessagesToApi } from '../lib/api-messages';
import { cdcDb } from '../lib/db';
import { addCounts, fence, plainCounts } from '../lib/fence';
import { log } from '../lib/pino';
import { withSpan } from '../lib/tracing';
import type { Act, CounterDeltas, PendingChange, PendingEntry } from '../types';
import { applyFlushDeltas } from '../utils/apply-flush-deltas';
import { isSequenceable, planFlushDeltas } from '../utils/plan-flush-deltas';
import { sendNamedEvents } from './send-named-events';

interface PreparedChange {
  change: PendingChange;
  activity: ProductRow['activity'];
}

/** Rows per activity batch insert (~30 parameters each, within Postgres's 65,535 limit). */
const activityChunkSize = 1000;

/** Row ids per `seq` read-back query on redelivery (one parameter each). */
const readBackChunkSize = 5000;

/** One link per trace among the writes; an activity without its trace or its span gets none. The SDK keeps 128 and counts the rest. */
function linksOf(activities: Act[]): Link[] {
  const linkByTraceId = new Map<string, Link>();
  for (const { traceId, sourceDetails } of activities) {
    const spanId = sourceDetails?.spanId;
    if (traceId && spanId) linkByTraceId.set(traceId, { context: { traceId, spanId, traceFlags: TraceFlags.NONE, isRemote: true } });
  }
  return [...linkByTraceId.values()];
}

function productTypeOf({ result: { tableMeta } }: PendingChange): ProductEntityType | null {
  return tableMeta.kind === 'entity' && hierarchy.isProduct(tableMeta.type) ? tableMeta.type : null;
}

/**
 * Records a flush in commit order within one transaction; redeliveries keep existing activity ids and are no-ops.
 * @returns The changes and acts recorded for the first time.
 */
async function persistFlush(prepared: PreparedChange[], acts: ActivityModel[]): Promise<{ fresh: PendingChange[]; freshActs: ActivityModel[] }> {
  let counted: CounterDeltas = new Map();
  let fresh: PendingChange[] = [];
  let freshActs: ActivityModel[] = [];
  const rows = [...prepared.map((item) => item.activity), ...acts];
  await cdcDb.transaction(async (tx) => {
    const insertedIds = new Set<string>();
    for (const chunk of chunks(rows, activityChunkSize)) {
      const inserted = await tx.insert(activitiesTable).values(chunk).onConflictDoNothing().returning({ id: activitiesTable.id });
      for (const row of inserted) insertedIds.add(row.id);
    }

    fresh = prepared.filter((item) => insertedIds.has(item.activity.id)).map((item) => item.change);
    freshActs = acts.filter(({ id }) => insertedIds.has(id));
    if (fresh.length > 0) {
      const plan = planFlushDeltas(fresh);
      // Exclude changes an active recount already counted.
      const seen = fresh.filter(({ xid, result }) => fence.sawChange(xid, result.activity.organizationId));
      if (seen.length > 0) {
        counted = plainCounts(planFlushDeltas(seen).countDeltasByChannelId);
        // Rebuilds already counted these rows; verify fences only track them for comparison.
        if (fence.mode === 'rebuild') addCounts(plan.countDeltasByChannelId, counted, -1);
      }
      await applyFlushDeltas(plan, tx);
    }

    const again = prepared
      .filter((item) => !insertedIds.has(item.activity.id))
      .map((item) => item.change)
      .filter(({ result }) => isSequenceable(result));
    for (const [tableName, changes] of Map.groupBy(again, ({ result }) => result.activity.tableName)) {
      const seqById = new Map<string, number>();
      const ids = [...new Set(changes.map(({ result }) => result.rowData.id))];
      for (const chunk of chunks(ids, readBackChunkSize)) {
        const idList = sql.join(
          chunk.map((id) => sql`${id}::uuid`),
          sql`, `,
        );
        const stored = await tx.execute<{ id: string; seq: string }>(sql`SELECT id, seq FROM ${sql.identifier(tableName)} WHERE id IN (${idList})`);
        for (const row of stored.rows) seqById.set(row.id, Number(row.seq));
      }
      for (const change of changes) change.seq = seqById.get(change.result.rowData.id);
    }
  });
  // Report only committed counts to the active fence.
  fence.addCounted(counted);
  return { fresh, freshActs };
}

/**
 * Persists each change idempotently and sends wire messages to the API.
 * Failures abort the flush without acknowledging the LSN, triggering replay.
 */
export async function recordFlush(transactions: PendingEntry[][]): Promise<void> {
  // Acts are persisted to activities only and not forwarded to the API.
  const prepared: PreparedChange[] = [];
  const acts: ActivityModel[] = [];
  const entries = transactions.flat();
  for (const entry of entries) {
    if ('result' in entry) prepared.push({ change: entry, activity: { ...entry.result.activity, id: generateActivityId(entry) } });
    else acts.push({ ...entry.activity, id: actId(entry.lsn) });
  }

  const attributes = { 'cdc.lsn': entries[0].lsn, 'cdc.changes': prepared.length, 'cdc.acts': acts.length };
  const links = linksOf([...prepared.map(({ activity }) => activity), ...acts]);
  await withSpan('cdc.flush', { attributes, links }, () => persistAndSend(prepared, acts));
}

async function persistAndSend(prepared: PreparedChange[], acts: ActivityModel[]): Promise<void> {
  const { fresh, freshActs } = await persistFlush(prepared, acts);
  // Started before the hand-over: after a failed one these changes are no longer new, and no replay sends their events.
  void sendNamedEvents(fresh, freshActs);

  // Send non-product rows individually in commit order.
  for (const { change, activity } of prepared) {
    if (!productTypeOf(change)) sendMessageToApi(activity, change.result.rowData);
  }

  // Batch product rows by type and action, one message per place in the hierarchy.
  const products = prepared.flatMap((item) => {
    const productType = productTypeOf(item.change);
    return productType ? [{ ...item, productType }] : [];
  });
  for (const group of Map.groupBy(products, ({ productType, activity }) => `${productType}:${activity.action}`).values()) {
    const changes = group.map((item) => item.change);
    const { productType, activity } = group[0];
    const { action } = activity;

    // Read `seq` after persistence (assigned now or read back on redelivery).
    const rows = group.map((item) => ({
      activity: item.activity,
      rowData: item.change.result.rowData,
      seq: item.change.seq,
      movedFrom: item.change.result.movedFrom,
    }));
    sendProductMessagesToApi(productType, rows);
    // Runs outside the flush transaction; failures abort the flush.
    if (action === 'delete') await stripEmbeddingReferences(productType, changes);

    log.trace('Group processed', { groupSize: group.length, entityType: activity.entityType, action });
  }
}
