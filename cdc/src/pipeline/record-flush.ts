// review status:unreviewed

import { sql } from 'drizzle-orm';
import { type EntityType, isProduct, type ProductEntityType } from 'shared';
import { type CleanSpanAttributes, cdcSpanNames } from 'shared/telemetry/tracing';
import { activitiesTable } from '#/modules/activities/activities-db';
import { stripEmbeddingReferences } from '../embeddings/embedding-strip';
import { generateActivityId, type ProductRow, securityEventId, sendMessageToApi, sendProductMessagesToApi } from '../lib/api-messages';
import { metrics } from '../lib/cdc-metrics';
import { cdcDb } from '../lib/db';
import { addCounts, fence, plainCounts } from '../lib/fence';
import { log } from '../lib/pino';
import { withSpan } from '../lib/tracing';
import { wsClient } from '../network/websocket-client';
import type { CounterDeltas, PendingChange, PendingEntry, SecurityActivity } from '../types';
import { applyFlushDeltas } from '../utils/apply-flush-deltas';
import { isStampable, planFlushDeltas, signalVersionsOf } from '../utils/plan-flush-deltas';

interface PreparedChange {
  change: PendingChange;
  activity: ProductRow['activity'];
}

type RecordedSecurityActivity = SecurityActivity & { id: string };

/** Rows per activity insert: a row binds about thirty parameters, and one statement takes 65,535 at most. */
const activityChunkSize = 1000;

/** Row ids per read of the `seq` a redelivered change's row already holds: one parameter each. */
const readBackChunkSize = 5000;

/** The attributes of a CDC span sending a change of `table`, tagged with its action. */
const cdcAttributes = ({ lsn, tag, table }: { lsn: string; tag: string; table: string }): CleanSpanAttributes => ({
  'cdc.lsn': lsn,
  'cdc.tag': tag,
  'cdc.table': table,
});

interface ActivityInput {
  type: string;
  /** Null for a security event, which changes no row. */
  action: string | null;
  subjectId?: string | null;
  entityType?: EntityType | null;
}

/** The attributes of an activity span; an absent subject reads `'unknown'`, an absent entity type `null`. */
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
 * Records a flush in commit order in one transaction: a redelivered change keeps its activity id and changes nothing.
 * @returns The versions each newly recorded change gave its versioned signals; a redelivered change has none.
 */
async function recordFlush(
  prepared: PreparedChange[],
  securityEvents: RecordedSecurityActivity[],
): Promise<Map<PendingChange, Record<string, number>>> {
  let counted: CounterDeltas = new Map();
  let signalVersions = new Map<PendingChange, Record<string, number>>();
  const rows = [...prepared.map((item) => item.activity), ...securityEvents];
  await cdcDb.transaction(async (tx) => {
    const insertedIds = new Set<string>();
    for (let offset = 0; offset < rows.length; offset += activityChunkSize) {
      const chunk = rows.slice(offset, offset + activityChunkSize);
      const inserted = await tx.insert(activitiesTable).values(chunk).onConflictDoNothing().returning({ id: activitiesTable.id });
      for (const row of inserted) insertedIds.add(row.id);
    }

    const fresh = prepared.filter((item) => insertedIds.has(item.activity.id)).map((item) => item.change);
    if (fresh.length > 0) {
      const plan = planFlushDeltas(fresh);
      // A recount that the stream has not passed yet already saw some of these source transactions.
      const seen = fresh.filter((change) => fence.sawTransaction(change.xid));
      if (seen.length > 0) {
        counted = plainCounts(planFlushDeltas(seen).countDeltasByChannelKey);
        // A rebuild wrote the count itself: what it saw is not counted a second time. A verify only compares.
        if (fence.mode === 'rebuild') addCounts(plan.countDeltasByChannelKey, counted, -1);
      }
      signalVersions = signalVersionsOf(fresh, await applyFlushDeltas(plan, tx));
    }

    const again = prepared
      .filter((item) => !insertedIds.has(item.activity.id))
      .map((item) => item.change)
      .filter(({ result }) => isStampable(result));
    for (const [tableName, changes] of Map.groupBy(again, ({ result }) => result.activity.tableName)) {
      const seqById = new Map<string, number>();
      const ids = [...new Set(changes.map(({ result }) => result.rowData.id))];
      for (let offset = 0; offset < ids.length; offset += readBackChunkSize) {
        const idList = sql.join(
          ids.slice(offset, offset + readBackChunkSize).map((id) => sql`${id}::uuid`),
          sql`, `,
        );
        const stored = await tx.execute<{ id: string; seq: string }>(sql`SELECT id, seq FROM ${sql.identifier(tableName)} WHERE id IN (${idList})`);
        for (const row of stored.rows) seqById.set(row.id, Number(row.seq));
      }
      for (const change of changes) change.seq = seqById.get(change.result.rowData.id);
    }
  });
  // Only what the transaction committed counts towards the comparison.
  fence.addCounted(counted);
  return signalVersions;
}

/**
 * Records each change once however often it is delivered; the handover to the API that follows is safe to repeat.
 * Any failure fails the flush: nothing is acknowledged, and the slot delivers the changes again.
 */
export async function recordAndHandOver(transactions: PendingEntry[][]): Promise<void> {
  const startMs = performance.now();
  await wsClient.whenConnected();

  // Only a change goes on past the activity rows: a security event reaches no listener of the API.
  const prepared: PreparedChange[] = [];
  const securityEvents: RecordedSecurityActivity[] = [];
  for (const entry of transactions.flat()) {
    if ('result' in entry) prepared.push({ change: entry, activity: { ...entry.result.activity, id: generateActivityId(entry) } });
    else securityEvents.push({ ...entry.activity, id: securityEventId(entry.lsn) });
  }

  const first = prepared[0]?.activity ?? securityEvents[0];
  const signalVersions = await withSpan(cdcSpanNames.createActivity, activityAttributes(first), () => recordFlush(prepared, securityEvents));

  // A row that is no product goes to the API alone and in commit order: its listeners act on that one row.
  for (const { change, activity } of prepared) {
    if (productTypeOf(change)) continue;
    const { rowData, movedFrom } = change.result;
    await withSpan(
      cdcSpanNames.sendMessage,
      cdcAttributes({ lsn: change.lsn, tag: activity.action, table: activity.tableName }),
      async (traceContext) => sendMessageToApi(activity, rowData, traceContext, { movedFrom, signalVersions: signalVersions.get(change) }),
    );
  }

  // Product rows go per type and action, one message per audience.
  const products = prepared.flatMap((item) => {
    const productType = productTypeOf(item.change);
    return productType ? [{ ...item, productType }] : [];
  });
  for (const group of Map.groupBy(products, ({ productType, activity }) => `${productType}:${activity.action}`).values()) {
    const changes = group.map((item) => item.change);
    const { productType, activity } = group[0];
    const { action } = activity;

    await withSpan(cdcSpanNames.sendMessage, cdcAttributes({ lsn: changes[0].lsn, tag: action, table: activity.tableName }), async (traceContext) => {
      // Read after recording: a row's seq is its stamp, or the one it already held when the change is delivered again.
      const rows = group.map((item) => ({
        activity: item.activity,
        rowData: item.change.result.rowData,
        seq: item.change.seq,
        movedFrom: item.change.result.movedFrom,
      }));
      sendProductMessagesToApi(productType, rows, traceContext);
      // Written outside the flush's transaction, and a failed statement fails the flush.
      if (action === 'delete') await stripEmbeddingReferences(productType, changes);
    });

    log.trace('Group processed', { groupSize: group.length, entityType: activity.entityType, action });
  }

  metrics.countFlush(prepared.length + securityEvents.length, performance.now() - startMs);
}
