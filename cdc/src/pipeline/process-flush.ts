import { sql } from 'drizzle-orm';
import { isProduct, type ProductEntityType } from 'shared';
import { activityAttrs, cdcAttrs, cdcSpanNames } from 'shared/telemetry/tracing';
import { activitiesTable } from '#/modules/activities/activities-db';
import { stripEmbeddingReferences } from '../embeddings/embedding-strip';
import { cdcDb } from '../lib/db';
import { log } from '../lib/pino';
import { withSpan } from '../lib/tracing';
import { wsClient } from '../network/websocket-client';
import { generateActivityId, type ProductRow, securityEventId, sendMessageToApi, sendProductMessagesToApi } from '../services/api-messages';
import { metrics } from '../services/cdc-metrics';
import { addCounts, fence, plainCounts } from '../services/fence';
import type { CounterDeltas, PendingEvent, PendingItem, SecurityActivity } from '../types';
import { applyBatchUnifiedDeltas } from '../utils/apply-unified-deltas';
import { computeBatchUnifiedDeltas, isStampable, signalVersionsOf } from '../utils/compute-unified-deltas';

/** A change with the activity it is recorded as: the parsed activity plus its id. */
interface PreparedEvent {
  event: PendingEvent;
  activity: ProductRow['activity'];
}

/** A security event's activity with the id its flush gave it. */
type RecordedSecurityActivity = SecurityActivity & { id: string };

/** Rows per activity insert: a row binds about thirty parameters, and one statement takes 65,535 at most. */
const activityChunkSize = 1000;

/** Row ids per read of the seq a change's row already holds, when the change is delivered again: one parameter each. */
const readBackChunkSize = 5000;

/** The product type of a change's row; null for a row that is no product: a membership, a tenant, a channel. */
function productTypeOf({ result: { tableMeta } }: PendingEvent): ProductEntityType | null {
  return tableMeta.kind === 'entity' && isProduct(tableMeta.type) ? tableMeta.type : null;
}

/**
 * Records a flush, in commit order and in one transaction: the activity rows, then the sequence values, counters and
 * row stamps of the changes whose activity this transaction inserted. An activity id comes from the commit position of
 * its source transaction and its index there, so a change delivered a second time inserts nothing and changes nothing:
 * its row keeps the seq it got the first time, read back here for the message. A security event is an activity row
 * alone, whose id and time are as stable.
 * @returns The versions each change this transaction recorded gave its versioned signals; a change delivered again has none.
 */
async function recordFlush(
  prepared: PreparedEvent[],
  securityEvents: RecordedSecurityActivity[],
): Promise<Map<PendingEvent, Record<string, number>>> {
  let counted: CounterDeltas = new Map();
  let signalVersions = new Map<PendingEvent, Record<string, number>>();
  const rows = [...prepared.map((item) => item.activity), ...securityEvents];
  await cdcDb.transaction(async (tx) => {
    const insertedIds = new Set<string>();
    for (let offset = 0; offset < rows.length; offset += activityChunkSize) {
      const chunk = rows.slice(offset, offset + activityChunkSize);
      const inserted = await tx.insert(activitiesTable).values(chunk).onConflictDoNothing().returning({ id: activitiesTable.id });
      for (const row of inserted) insertedIds.add(row.id);
    }

    const fresh = prepared.filter((item) => insertedIds.has(item.activity.id)).map((item) => item.event);
    if (fresh.length > 0) {
      const plan = computeBatchUnifiedDeltas(fresh);
      // A recount that the stream has not passed yet already saw some of these source transactions.
      const seen = fresh.filter((event) => fence.sawTransaction(event.xid));
      if (seen.length > 0) {
        counted = plainCounts(computeBatchUnifiedDeltas(seen).countDeltasByChannelKey);
        // A rebuild wrote the count itself: what it saw is not counted a second time. A verify only compares.
        if (fence.mode === 'rebuild') addCounts(plan.countDeltasByChannelKey, counted, -1);
      }
      signalVersions = signalVersionsOf(fresh, await applyBatchUnifiedDeltas(plan, tx));
    }

    const again = prepared
      .filter((item) => !insertedIds.has(item.activity.id))
      .map((item) => item.event)
      .filter(({ result }) => isStampable(result));
    for (const [tableName, events] of Map.groupBy(again, ({ result }) => result.activity.tableName)) {
      const seqById = new Map<string, number>();
      const ids = [...new Set(events.map(({ result }) => result.rowData.id))];
      for (let offset = 0; offset < ids.length; offset += readBackChunkSize) {
        const idList = sql.join(
          ids.slice(offset, offset + readBackChunkSize).map((id) => sql`${id}::uuid`),
          sql`, `,
        );
        const stored = await tx.execute<{ id: string; seq: string }>(sql`SELECT id, seq FROM ${sql.identifier(tableName)} WHERE id IN (${idList})`);
        for (const row of stored.rows) seqById.set(row.id, Number(row.seq));
      }
      for (const event of events) event.seq = seqById.get(event.result.rowData.id);
    }
  });
  // Only what the transaction committed counts towards the comparison.
  fence.addCounted(counted);
  return signalVersions;
}

/**
 * One flush:
 *   1. wait for the API: a change the worker cannot hand over is left in the WAL
 *   2. record it in one transaction, in commit order across entity types and actions: activity rows, sequence values,
 *      counters, row stamps
 *   3. hand the changes to the API: the rows that are no product in commit order, then the product rows per type and
 *      action, each group followed by its embedding reference strip
 *
 * Step 2 happens exactly once per change however often the change is delivered; step 3 repeats when it is delivered
 * again, and each part of it is safe to repeat. Whatever fails rejects the flush: the caller then acknowledges nothing
 * and the stream is read again from the last acknowledged position. Nothing is retried here and nothing is left out.
 */
export async function processFlush(transactions: PendingItem[][]): Promise<void> {
  const startMs = performance.now();
  await wsClient.whenConnected();

  // Only a change goes on past the activity rows: a security event reaches no listener of the API.
  const prepared: PreparedEvent[] = [];
  const securityEvents: RecordedSecurityActivity[] = [];
  for (const item of transactions.flat()) {
    if ('result' in item) prepared.push({ event: item, activity: { ...item.result.activity, id: generateActivityId(item) } });
    else securityEvents.push({ ...item.activity, id: securityEventId(item.lsn) });
  }

  const first = prepared[0]?.activity ?? securityEvents[0];
  const signalVersions = await withSpan(cdcSpanNames.createActivity, activityAttrs(first), () => recordFlush(prepared, securityEvents));

  // A row that is no product goes to the API alone and in commit order: its listeners act on that one row.
  for (const { event, activity } of prepared) {
    if (productTypeOf(event)) continue;
    const { rowData, movedFrom } = event.result;
    await withSpan(cdcSpanNames.processWal, cdcAttrs({ lsn: event.lsn, tag: activity.action, table: activity.tableName }), async (traceContext) =>
      sendMessageToApi(activity, rowData, traceContext, {
        movedFrom,
        signalVersions: signalVersions.get(event),
        formerMemberIds: event.formerMemberIds,
      }),
    );
  }

  // Product rows go per type and action, one message per audience.
  const products = prepared.flatMap((item) => {
    const productType = productTypeOf(item.event);
    return productType ? [{ ...item, productType }] : [];
  });
  for (const group of Map.groupBy(products, ({ productType, activity }) => `${productType}:${activity.action}`).values()) {
    const events = group.map((item) => item.event);
    const { productType, activity } = group[0];
    const { action } = activity;

    await withSpan(cdcSpanNames.processWal, cdcAttrs({ lsn: events[0].lsn, tag: action, table: activity.tableName }), async (traceContext) => {
      // Read after recording: a row's seq is its stamp, or the one it already held when the change is delivered again.
      const rows = group.map((item) => ({
        activity: item.activity,
        rowData: item.event.result.rowData,
        seq: item.event.seq,
        movedFrom: item.event.result.movedFrom,
      }));
      sendProductMessagesToApi(productType, rows, traceContext);
      // Written outside the flush's transaction, and a statement that fails rejects the flush.
      if (action === 'delete') await stripEmbeddingReferences(productType, events);
    });

    log.trace('Group processed', { groupSize: group.length, entityType: activity.entityType, action });
  }

  metrics.recordProcessing(prepared.length + securityEvents.length, performance.now() - startMs);
}
