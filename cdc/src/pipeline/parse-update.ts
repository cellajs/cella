// review:unreviewed

import type { Pgoutput } from 'pg-logical-replication';
import { hierarchy, isProduct } from 'shared';
import { isReferenceStripWrite } from '../embeddings/embedding-strip';
import { createActivity } from '../lib/create-activity';
import { changesOf, convertRowKeys, isTombstone, pickPermissionRowData, stripRowData } from '../lib/row-image';
import type { TableMeta } from '../types';
import type { ParseMessageResult } from './parse-message';

/** Non-user-edited columns excluded from change detection (`isReferenceStripWrite` relies on `stx` being excluded). */
const bookkeepingFields = new Set(['stx', 'seq', 'path']);

/**
 * Parses an update message; product soft deletes become `delete` actions carrying the tombstone and prior row.
 * @returns Null for bookkeeping-only, `updatedAt`-only, tombstone, or embedding-strip updates.
 * @throws If `message.old` is missing (requires REPLICA IDENTITY FULL).
 */
export function parseUpdate(tableMeta: TableMeta, message: Pgoutput.MessageUpdate): ParseMessageResult | null {
  if (!message.old) throw new Error(`An update of ${message.relation.name} carries no old row: the table needs REPLICA IDENTITY FULL`);
  const rowData = convertRowKeys(message.new, tableMeta.columnNameMap);
  const oldRowData = convertRowKeys(message.old, tableMeta.columnNameMap);

  // JSON comparison handles nested objects and arrays.
  const changedFields = Object.keys(rowData).filter(
    (field) => !bookkeepingFields.has(field) && JSON.stringify(oldRowData[field]) !== JSON.stringify(rowData[field]),
  );

  // No-op writes still advance `updatedAt`.
  if (changedFields.every((field) => field === 'updatedAt')) return null;

  // A write that kept the stored `stx` set no ids of its own: its change must not pass for the previous writer's echo.
  const keptStx = JSON.stringify(oldRowData.stx) === JSON.stringify(rowData.stx);

  if (isTombstone(oldRowData) && isTombstone(rowData)) return null;

  if (isTombstone(rowData) && isProduct(tableMeta.type)) {
    const activity = createActivity(tableMeta, rowData, 'delete');
    if (keptStx) activity.stx = null;
    return { activity, rowData: stripRowData(tableMeta, rowData), oldRowData: stripRowData(tableMeta, oldRowData), movedFrom: null, tableMeta };
  }

  // Skip CDC's own embedding reference strip writes.
  if (isReferenceStripWrite(tableMeta.type, changedFields)) return null;

  const activity = createActivity(tableMeta, rowData, 'update', changedFields);
  activity.changes = changesOf(tableMeta, oldRowData, rowData);
  if (keptStx) activity.stx = null;

  // Detect moves via ancestor path; a channel's own id never changes on update.
  const oldLocation = hierarchy.computeProductPath(tableMeta.type, oldRowData);
  const newLocation = hierarchy.computeProductPath(tableMeta.type, rowData);
  const moved = oldLocation !== null && newLocation !== null && oldLocation !== newLocation;
  const movedFrom = moved ? pickPermissionRowData(oldRowData) : null;

  // Strip large and unserved columns after diffing.
  return {
    activity,
    rowData: stripRowData(tableMeta, rowData),
    oldRowData: stripRowData(tableMeta, oldRowData),
    movedFrom,
    tableMeta,
  };
}
