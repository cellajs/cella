// review:unreviewed

import { appConfig, hierarchy, pathHomeId } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import type { ActivityRow } from '#/lib/activity-bus';
import { maxStreamChangeIds, maxStreamChangeRows } from '#/modules/entities/stream/frames';
import { computeJitterWindow } from '#/modules/entities/stream/subscriber-manager';
import type { StreamProductEvent } from '#/modules/entities/stream/types';
import type { StreamChange } from '#/schemas';

function overflowOf(action: StreamChange['action'], entries: StreamChange['rows']): NonNullable<StreamChange['overflow']> {
  const subjectIds = entries.length <= maxStreamChangeIds ? entries.map(({ subjectId }) => subjectId) : null;
  if (action === 'delete') return { afterSeq: null, untilSeq: null, subjectIds };
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const { seq } of entries) {
    if (seq === null) continue;
    low = Math.min(low, seq);
    high = Math.max(high, seq);
  }
  return { afterSeq: low - 1, untilSeq: high, subjectIds };
}

/**
 * Builds the change frame that every subscriber who may read these rows gets; it never carries row data.
 * @param rows - The event's rows that its subscribers may read.
 */
export function buildStreamChange(event: StreamProductEvent, rows: ActivityRow[] = event.rows): StreamChange {
  const { entityType } = event;

  // Home channel id for fetch prioritizing and unseen grouping; the organization sequence does not depend on it.
  const channelId = hierarchy.resolveHomeId(entityType, asRecord(event));
  const path = hierarchy.computeProductPath(entityType, asRecord(event)) ?? event.organizationId;

  const entries = rows.map(({ rowData, seq, stx, actorId }) => ({
    subjectId: rowData.id,
    seq: seq ?? null,
    stx: stx && { mutationId: stx.mutationId, sourceId: stx.sourceId },
    actorId,
  }));
  const overflowed = entries.length > maxStreamChangeRows;

  let propagation: StreamChange['propagation'] = null;
  const embedded = appConfig.productEmbeddings.some(({ embeddedProductType }) => embeddedProductType === entityType);
  if (embedded && !overflowed) {
    // A host learns of an embedded change from this hint, or past the row cap from refetching its lists.
    const ids = entries.map(({ subjectId }) => subjectId);
    const [update, remove] = event.action === 'delete' ? [[], ids] : [ids, []];
    propagation = { embeddedProductType: entityType, update, remove };
  }

  return {
    action: event.action,
    productType: entityType,
    organizationId: event.organizationId,
    tenantId: event.tenantId,
    channelId,
    path,
    rows: overflowed ? [] : entries,
    overflow: overflowed ? overflowOf(event.action, entries) : null,
    jitterWindow: computeJitterWindow(event.organizationId),
    propagation,
  };
}

/**
 * Builds the move-out frame for subscribers who could read the rows before their move but not after it.
 * @param event - The update that moved the rows.
 * @param rows - The moved rows the subscribers lost, each with `movedFrom` set to its permission fields before the move.
 * @returns A frame under the rows' shared old path and home channel, else under the organization with no channel.
 */
export function buildMoveOut(event: StreamProductEvent, rows: ActivityRow[]): StreamChange {
  const base = buildStreamChange(event, rows);
  const oldPaths = [
    ...new Set(rows.map(({ movedFrom }) => (movedFrom && hierarchy.computeProductPath(event.entityType, movedFrom)) || event.organizationId)),
  ];
  const oldPath = oldPaths.length === 1 ? oldPaths[0] : undefined;
  return {
    ...base,
    action: 'moveOut',
    path: oldPath ?? event.organizationId,
    channelId: oldPath ? pathHomeId(oldPath) : null,
    // The frame only removes: no browser tab takes it for its own echo, and there is no range to fetch.
    rows: base.rows.map((entry) => ({ ...entry, stx: null, actorId: null })),
    overflow: base.overflow && { ...base.overflow, afterSeq: null, untilSeq: null },
    propagation: null,
  };
}
