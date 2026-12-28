// review:unreviewed

import type { ProductEntityType } from 'shared';
import type { PermissionRowData } from 'shared/sync/permission-row-data';
import { objectKeys } from 'shared/utils/object-keys';
import type { TraceContext } from '#/lib/activity-bus';
import type { CdcMessageInput } from '#/lib/cdc-socket';
import { activitySchema } from '#/modules/activities/activities-schema';
import { pick } from '#/utils/pick';
import { wsClient } from '../network/websocket-client';
import type { CdcActivity } from '../pipeline/parse-message';
import type { CdcRowData, PendingChange } from '../types';
import { channelIdColumnKeys } from '../utils/channel-columns';
import { getStringValue, pickPermissionRowData } from './row-image';

/** Activity with the deterministic id assigned during flush. */
interface RecordedActivity extends CdcActivity {
  id: string;
}

function padLsn(lsn: string): string {
  const [hi, lo] = lsn.split('/');
  return `${hi.padStart(8, '0')}-${lo.padStart(8, '0')}`;
}

/**
 * Deterministic activity id for idempotent redelivery.
 * @returns Zero-padded commit LSN and index, sortable in commit order.
 */
export function generateActivityId({ commitLsn, index }: Pick<PendingChange, 'commitLsn' | 'index'>): string {
  return `${padLsn(commitLsn)}-${String(index).padStart(8, '0')}`;
}

/** Deterministic activity id for an act; `-m` prevents collision with row changes. */
export function actId(messageLsn: string): string {
  return `${padLsn(messageLsn)}-m`;
}

/** Sends a non-product row message; throws on failure to abort the flush and retry. */
export function sendMessageToApi(activity: RecordedActivity, rowData: CdcRowData, traceContext: TraceContext): void {
  wsClient.send({
    activity: pick(activity, objectKeys(activitySchema.shape)),
    rowData,
    requestId: activity.requestId ?? undefined,
    _trace: traceContext,
  });
}

/** Product row queued for API delivery; `movedFrom` lets the API drop subscribers who lost access after a move. */
export interface ProductRow {
  activity: RecordedActivity;
  rowData: CdcRowData;
  /** The row's assigned sequence number. */
  seq?: number;
  movedFrom?: PermissionRowData | null;
}

/** The channel id columns of a product row; a column its table lacks is absent. */
function ancestorIdsOf(rowData: CdcRowData): Record<string, string | null> {
  return Object.fromEntries(channelIdColumnKeys.filter((key) => key in rowData).map((key) => [key, getStringValue(rowData, key)]));
}

/** Builds one message from rows with equal `ancestorIdsOf`. */
function buildProductMessage(productType: ProductEntityType, rows: ProductRow[], traceContext: TraceContext): CdcMessageInput {
  const { type, action, organizationId } = rows[0].activity;
  // Product tables enforce NOT NULL on `organization_id`; a missing organizationId already fails delta planning.
  if (!organizationId) throw new Error(`A ${productType} activity without its organization`);
  return {
    activity: { type, action, entityType: productType, organizationId },
    ancestorIds: ancestorIdsOf(rows[0].rowData),
    rows: rows.map(({ activity, rowData, seq, movedFrom }) => {
      const { id, createdBy, deletedAt, publishedAt } = pickPermissionRowData(rowData);
      return {
        activityId: activity.id,
        actorId: activity.actorId,
        changedFields: activity.changedFields,
        rowData: { id, createdBy, deletedAt, publishedAt },
        seq,
        ...(movedFrom ? { movedFrom } : {}),
      };
    }),
    _trace: traceContext,
  };
}

/** Sends product rows, one message per place; throws on failure (each row carries its `seq` because org-wide ordering has gaps per place). */
export function sendProductMessagesToApi(productType: ProductEntityType, rows: ProductRow[], traceContext: TraceContext): void {
  const places = Map.groupBy(rows, (row) => JSON.stringify(ancestorIdsOf(row.rowData)));
  for (const place of places.values()) wsClient.send(buildProductMessage(productType, place, traceContext));
}
