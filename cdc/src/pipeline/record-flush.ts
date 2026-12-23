// review:unreviewed

import { sql } from 'drizzle-orm';
import { type EntityType, isProduct, type ProductEntityType } from 'shared';
import { type CleanSpanAttributes, cdcSpanNames } from 'shared/telemetry/tracing';
import { chunks } from 'shared/utils/chunks';
import { type ActivityModel, activitiesTable } from '#/modules/activities/activities-db';
import { stripEmbeddingReferences } from '../embeddings/embedding-strip';
import { generateActivityId, type ProductRow, securityEventId, sendMessageToApi, sendProductMessagesToApi } from '../lib/api-messages';
import { cdcDb } from '../lib/db';
import { addCounts, fence, plainCounts } from '../lib/fence';
import { log } from '../lib/pino';
import { withSpan } from '../lib/tracing';
import { wsClient } from '../network/websocket-client';
import type { CounterDeltas, PendingChange, PendingEntry } from '../types';
import { applyFlushDeltas } from '../utils/apply-flush-deltas';
import { isSequenceable, planFlushDeltas, signalCountersOf } from '../utils/plan-flush-deltas';
import { sendNamedEvents } from './send-named-events';

interface PreparedChange {
  change: PendingChange;
  activity: ProductRow['activity'];
}

/** Rows per activity batch insert (~30 parameters each, within Postgres's 65,535 limit). */
const activityChunkSize = 1000;

/** Row ids per `seq` read-back query on redelivery (one parameter each). */
const readBackChunkSize = 5000;

/** Span attributes for a CDC message handoff. */
const cdcAttributes = ({ lsn, tag, table }: { lsn: string; tag: string; table: string }): CleanSpanAttributes => ({
  'cdc.lsn': lsn,
  'cdc.tag': tag,
  'cdc.table': table,
});

interface ActivityInput {
  type: string;
  /** Null for security events, which modify no table row. */
  action: string | null;
  subjectId?: string | null;
  entityType?: EntityType | null;
}

/** Span attributes for an activity recording span; defaults missing subject to `'unknown'`. */
const activityAttributes = (input: ActivityInput): CleanSpanAttributes => ({
  'activity.type': input.type,
  'activity.action': input.action,
  'activity.subject_id': input.subjectId ?? 'unknown',
  'activity.entity_type': input.entityType ?? null,
});

function productTypeOf({ result: { tableMeta } }: PendingChange): ProductEntityType | null {
  return tableMeta.kind === 'entity' && isProduct(tableMeta.type) ? tableMeta.type : null;
}

/**
 * Records a flush in commit order within one transaction; redeliveries keep existing activity ids and are no-ops.
 * @returns The changes and security events recorded for the first time, and durable signal counters per newly recorded change.
 */
async function recordFlush(
  prepared: PreparedChange[],
  securityEvents: ActivityModel[],
): Promise<{ fresh: PendingChange[]; freshSecurityEvents: ActivityModel[]; signalCounters: Map<PendingChange, Record<string, number>> }> {
  let counted: CounterDeltas = new Map();
  let signalCounters = new Map<PendingChange, Record<string, number>>();
  let fresh: PendingChange[] = [];
  let freshSecurityEvents: ActivityModel[] = [];
  const rows = [...prepared.map((item) => item.activity), ...securityEvents];
  await cdcDb.transaction(async (tx) => {
    const insertedIds = new Set<string>();
    for (const chunk of chunks(rows, activityChunkSize)) {
      const inserted = await tx.insert(activitiesTable).values(chunk).onConflictDoNothing().returning({ id: activitiesTable.id });
      for (const row of inserted) insertedIds.add(row.id);
    }

    fresh = prepared.filter((item) => insertedIds.has(item.activity.id)).map((item) => item.change);
    freshSecurityEvents = securityEvents.filter(({ id }) => insertedIds.has(id));
    if (fresh.length > 0) {
      const plan = planFlushDeltas(fresh);
      // Exclude transactions already visible to an active recount snapshot.
      const seen = fresh.filter((change) => fence.sawTransaction(change.xid));
      if (seen.length > 0) {
        counted = plainCounts(planFlushDeltas(seen).countDeltasByChannelKey);
        // Rebuilds already counted these rows; verify fences only track them for comparison.
        if (fence.mode === 'rebuild') addCounts(plan.countDeltasByChannelKey, counted, -1);
      }
      signalCounters = signalCountersOf(fresh, await applyFlushDeltas(plan, tx));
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
  return { fresh, freshSecurityEvents, signalCounters };
}

/**
 * Persists each change idempotently and sends wire messages to the API.
 * Failures abort the flush without acknowledging the LSN, triggering replay.
 */
export async function recordAndHandOver(transactions: PendingEntry[][]): Promise<void> {
  await wsClient.whenConnected();

  // Security events are persisted to activities only and not forwarded to the API.
  const prepared: PreparedChange[] = [];
  const securityEvents: ActivityModel[] = [];
  for (const entry of transactions.flat()) {
    if ('result' in entry) prepared.push({ change: entry, activity: { ...entry.result.activity, id: generateActivityId(entry) } });
    else securityEvents.push({ ...entry.activity, id: securityEventId(entry.lsn) });
  }

  const first = prepared[0]?.activity ?? securityEvents[0];
  const { fresh, freshSecurityEvents, signalCounters } = await withSpan(cdcSpanNames.createActivity, activityAttributes(first), () =>
    recordFlush(prepared, securityEvents),
  );
  // Sent before the hand-over, which the API may reject.
  await sendNamedEvents(fresh, freshSecurityEvents);

  // Send non-product rows individually in commit order.
  for (const { change, activity } of prepared) {
    if (productTypeOf(change)) continue;
    const { rowData, movedFrom } = change.result;
    await withSpan(
      cdcSpanNames.sendMessage,
      cdcAttributes({ lsn: change.lsn, tag: activity.action, table: activity.tableName }),
      async (traceContext) => sendMessageToApi(activity, rowData, traceContext, { movedFrom, signalCounters: signalCounters.get(change) }),
    );
  }

  // Batch product rows by type and action, one message per audience.
  const products = prepared.flatMap((item) => {
    const productType = productTypeOf(item.change);
    return productType ? [{ ...item, productType }] : [];
  });
  for (const group of Map.groupBy(products, ({ productType, activity }) => `${productType}:${activity.action}`).values()) {
    const changes = group.map((item) => item.change);
    const { productType, activity } = group[0];
    const { action } = activity;

    await withSpan(cdcSpanNames.sendMessage, cdcAttributes({ lsn: changes[0].lsn, tag: action, table: activity.tableName }), async (traceContext) => {
      // Read `seq` after persistence (assigned now or read back on redelivery).
      const rows = group.map((item) => ({
        activity: item.activity,
        rowData: item.change.result.rowData,
        seq: item.change.seq,
        movedFrom: item.change.result.movedFrom,
      }));
      sendProductMessagesToApi(productType, rows, traceContext);
      // Runs outside the flush transaction; failures abort the flush.
      if (action === 'delete') await stripEmbeddingReferences(productType, changes);
    });

    log.trace('Group processed', { groupSize: group.length, entityType: activity.entityType, action });
  }
}
