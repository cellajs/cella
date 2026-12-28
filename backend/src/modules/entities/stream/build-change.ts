// review:unreviewed

import { hierarchy, pathHomeId } from 'shared';
import type { ActivityRow } from '#/lib/activity-bus';
import { maxStreamChangeRows } from '#/modules/entities/stream/frames';
import { computeJitterWindow } from '#/modules/entities/stream/subscriber-manager';
import type { StreamProductEvent } from '#/modules/entities/stream/types';
import type { StreamChange } from '#/schemas';

/**
 * Builds the change frame that every subscriber who may read these rows gets; it never carries row data.
 * @param rows - The event's rows that its subscribers may read, at least one.
 */
export function buildStreamChange(event: StreamProductEvent, rows: ActivityRow[] = event.rows): StreamChange {
  const { action, entityType, organizationId } = event;
  const place = rows[0].rowData;
  const listed = rows.length <= maxStreamChangeRows;
  const seqs = rows.flatMap(({ seq }) => seq ?? []);
  // A row without a `seq` is in no range: an unlisted one leaves the client only a read of the whole lane.
  const hasRange = seqs.length > 0 && (listed || seqs.length === rows.length);

  return {
    action,
    productType: entityType,
    organizationId,
    // Home channel id for fetch prioritizing and unseen grouping; the organization sequence does not depend on it.
    channelId: hierarchy.resolveHomeId(entityType, place),
    path: hierarchy.computeProductPath(entityType, place) ?? organizationId,
    afterSeq: hasRange ? seqs.reduce((low, seq) => Math.min(low, seq)) - 1 : null,
    untilSeq: hasRange ? seqs.reduce((high, seq) => Math.max(high, seq)) : null,
    rows: listed ? rows.map(({ rowData, seq }) => ({ subjectId: rowData.id, seq: seq ?? null })) : null,
    jitterWindow: computeJitterWindow(organizationId),
  };
}

/**
 * Builds the move-out frame for subscribers who could read the rows before their move but not after it.
 * @param event - The update that moved the rows.
 * @param rows - The moved rows the subscribers lost, each with `movedFrom` set to its permission fields before the move.
 * @returns A frame under the rows' shared old path and home channel, else under the organization with no channel.
 */
export function buildMoveOut(event: StreamProductEvent, rows: ActivityRow[]): StreamChange {
  const oldPaths = [
    ...new Set(rows.map(({ movedFrom }) => (movedFrom && hierarchy.computeProductPath(event.entityType, movedFrom)) || event.organizationId)),
  ];
  const oldPath = oldPaths.length === 1 ? oldPaths[0] : undefined;
  return {
    // No range the subscriber may read holds these rows: the frame only removes.
    ...buildStreamChange(
      event,
      rows.map((row) => ({ ...row, seq: undefined })),
    ),
    action: 'moveOut',
    path: oldPath ?? event.organizationId,
    channelId: oldPath ? pathHomeId(oldPath) : null,
  };
}
