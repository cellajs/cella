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
import { pickPermissionRowData } from '../utils/permission-row-data';
import { resolveChannelKey } from '../utils/plan-flush-deltas';

type ProductMessageInput = Extract<CdcMessageInput, { rows: unknown }>;

/** An activity with the id its flush gave it. */
interface RecordedActivity extends CdcActivity {
  id: string;
}

type SentActivity = Omit<RecordedActivity, keyof typeof unsentActivityColumns>;

function toSentActivity(activity: RecordedActivity): SentActivity {
  const { kind, outcome, source, proofType, proofId, requestId, traceId, sourceDetails, changes, details, ...wire } = activity;
  return wire;
}

/** Activity columns each product row carries, typed as CDC records them. */
type RowActivityColumns = 'actorId' | 'changedFields' | 'stx';

/** A product row of a message; `movedFrom` lets the stream tell who lost access after a move. */
type CdcMessageRow = Omit<ProductMessageInput['rows'][number], RowActivityColumns> & Pick<CdcActivity, RowActivityColumns>;

/** The message of a non-product row, sent whole. */
interface CdcRowMessage extends Omit<Exclude<CdcMessageInput, { rows: unknown }>, 'activity'> {
  activity: SentActivity;
}

/** The message of one audience's product rows; the API derives the change frames from the rows. */
interface CdcProductMessage extends Omit<ProductMessageInput, 'activity' | 'rows'> {
  activity: Omit<SentActivity, PerRowActivityColumns | 'organizationId' | 'tenantId'> & {
    entityType: ProductEntityType;
    organizationId: string;
    tenantId: string;
  };
  rows: CdcMessageRow[];
}

/** What CDC sends the API for a change: the envelope `cdcMessageSchema` takes, the activity as CDC records it. */
export type CdcOutboundMessage = CdcRowMessage | CdcProductMessage;

function padLsn(lsn: string): string {
  const [hi, lo] = lsn.split('/');
  return `${hi.padStart(8, '0')}-${lo.padStart(8, '0')}`;
}

/**
 * Activity id of a change, equal on every delivery: a change delivered again records nothing new.
 * @returns Zero-padded commit LSN and index: unique, and in commit order under string comparison.
 */
export function generateActivityId({ commitLsn, index }: Pick<PendingChange, 'commitLsn' | 'index'>): string {
  return `${padLsn(commitLsn)}-${String(index).padStart(8, '0')}`;
}

/** Activity id of a security event; `-m` tells it apart from a change whose commit starts where the message ends. */
export function securityEventId(messageLsn: string): string {
  return `${padLsn(messageLsn)}-m`;
}

/** Sends a non-product row whole; a failed send throws to fail the flush, and the change is delivered again. */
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

/** One product row of a flush; `seq` is the sequence value the row holds. */
export interface ProductRow {
  activity: RecordedActivity;
  rowData: CdcRowData;
  seq?: number;
  movedFrom?: PermissionRowData | null;
}

function buildProductMessage(productType: ProductEntityType, rows: ProductRow[], traceContext: TraceContext): CdcProductMessage {
  const { id, actorId, subjectId, changedFields, stx, createdAt, organizationId, tenantId, ...shared } = toSentActivity(rows[0].activity);
  // Product tables hold both NOT NULL, and a row without its organization already failed the flush's count deltas.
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

/**
 * Sends the product rows of one type in one message per audience, the rows under one path; a failed send throws.
 * Each row carries its sequence value: one order per organization leaves gaps within one audience.
 */
export function sendProductMessagesToApi(productType: ProductEntityType, rows: ProductRow[], traceContext: TraceContext): void {
  const audiences = Map.groupBy(
    rows,
    (row) => hierarchy.computeProductPath(productType, row.rowData) ?? resolveChannelKey(productType, row.rowData, row.activity),
  );
  for (const audience of audiences.values()) wsClient.send(buildProductMessage(productType, audience, traceContext));
}
