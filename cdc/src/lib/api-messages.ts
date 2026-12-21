// review:unreviewed

import { hierarchy, type ProductEntityType } from 'shared';
import type { PermissionRowData } from 'shared/sync/permission-row-data';
import type { TraceContext } from 'shared/telemetry/tracing';
import type { PerRowActivityColumns } from '#/lib/activity-bus';
import type { CdcMessageInput } from '#/lib/cdc-socket';
import type { unsentActivityColumns } from '#/modules/activities/activities-schema';
import { wsClient } from '../network/websocket-client';
import type { CdcActivity } from '../pipeline/parse-message';
import type { CdcRowData, PendingChange } from '../types';
import { resolveChannelKey } from '../utils/plan-flush-deltas';
import { pickPermissionRowData } from './row-image';

type ProductMessageInput = Extract<CdcMessageInput, { rows: unknown }>;

/** Activity with the deterministic id assigned during flush. */
interface RecordedActivity extends CdcActivity {
  id: string;
}

type SentActivity = Omit<RecordedActivity, keyof typeof unsentActivityColumns>;

function toSentActivity(activity: RecordedActivity): SentActivity {
  const { kind, outcome, source, proofType, proofId, requestId, traceId, sourceDetails, changes, details, ...wire } = activity;
  return wire;
}

/** Activity columns carried per product row. */
type RowActivityColumns = 'actorId' | 'changedFields' | 'stx';

/** Product row payload; `movedFrom` lets the API drop subscribers who lost access after a move. */
type CdcMessageRow = Omit<ProductMessageInput['rows'][number], RowActivityColumns> & Pick<CdcActivity, RowActivityColumns>;

/** Wire message for a single non-product row. */
interface CdcRowMessage extends Omit<Exclude<CdcMessageInput, { rows: unknown }>, 'activity'> {
  activity: SentActivity;
}

/** Wire message for one audience's product rows; the API derives stream frames from them. */
interface CdcProductMessage extends Omit<ProductMessageInput, 'activity' | 'rows'> {
  activity: Omit<SentActivity, PerRowActivityColumns | 'organizationId' | 'tenantId'> & {
    entityType: ProductEntityType;
    organizationId: string;
    tenantId: string;
  };
  rows: CdcMessageRow[];
}

/** Outbound CDC-to-API change message matching `cdcMessageSchema`. */
export type CdcOutboundMessage = CdcRowMessage | CdcProductMessage;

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

/** Deterministic activity id for a security event; `-m` prevents collision with row changes. */
export function securityEventId(messageLsn: string): string {
  return `${padLsn(messageLsn)}-m`;
}

/** Sends a non-product row message; throws on failure to abort the flush and retry. */
export function sendMessageToApi(
  activity: RecordedActivity,
  rowData: CdcRowData,
  traceContext: TraceContext,
  { movedFrom, signalCounters }: { movedFrom?: PermissionRowData | null; signalCounters?: Record<string, number> } = {},
): void {
  const message: CdcRowMessage = { activity: toSentActivity(activity), rowData, _trace: traceContext };
  if (movedFrom) message.movedFrom = movedFrom;
  if (signalCounters) message.signalCounters = signalCounters;
  if (activity.requestId) message.requestId = activity.requestId;
  wsClient.send(message);
}

/** Product row queued for API delivery; `seq` is the row's assigned sequence number. */
export interface ProductRow {
  activity: RecordedActivity;
  rowData: CdcRowData;
  seq?: number;
  movedFrom?: PermissionRowData | null;
}

function buildProductMessage(productType: ProductEntityType, rows: ProductRow[], traceContext: TraceContext): CdcProductMessage {
  const { id, actorId, subjectId, changedFields, stx, createdAt, organizationId, tenantId, ...shared } = toSentActivity(rows[0].activity);
  // Product tables enforce NOT NULL on both; missing organizationId already fails delta planning.
  if (!organizationId || !tenantId) throw new Error(`A ${productType} activity without its tenant or organization`);
  return {
    activity: { ...shared, entityType: productType, organizationId, tenantId },
    rows: rows.map(({ activity, rowData, seq, movedFrom }) => ({
      activityId: activity.id,
      actorId: activity.actorId,
      changedFields: activity.changedFields,
      stx: activity.stx,
      rowData: pickPermissionRowData(rowData),
      seq,
      ...(movedFrom ? { movedFrom } : {}),
    })),
    _trace: traceContext,
  };
}

/** Sends product rows grouped by audience path; throws on failure (each row carries its `seq` because org-wide ordering has per-audience gaps). */
export function sendProductMessagesToApi(productType: ProductEntityType, rows: ProductRow[], traceContext: TraceContext): void {
  const audiences = Map.groupBy(
    rows,
    (row) => hierarchy.computeProductPath(productType, row.rowData) ?? resolveChannelKey(productType, row.rowData, row.activity),
  );
  for (const audience of audiences.values()) wsClient.send(buildProductMessage(productType, audience, traceContext));
}
