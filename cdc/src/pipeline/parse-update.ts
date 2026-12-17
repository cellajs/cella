// review:unreviewed

import type { Pgoutput } from 'pg-logical-replication';
import { hierarchy, isProduct } from 'shared';
import { isReferenceStripWrite } from '../embeddings/embedding-strip';
import { createActivity } from '../lib/create-activity';
import type { TableMeta } from '../types';
import { convertRowKeys } from '../utils/convert-row-keys';
import { getChangedFields } from '../utils/get-changed-fields';
import { isTombstone } from '../utils/is-tombstone';
import { pickPermissionRowData } from '../utils/permission-row-data';
import { changesOf } from '../utils/recorded-changes';
import { stripRowData } from '../utils/strip-row-data';
import type { ParseMessageResult } from './parse-message';

/**
 * None is a user's edit: CDC writes `seq`, every write rewrites `stx`, and `path` is generated from the channel id columns.
 * `isReferenceStripWrite` relies on `stx` staying out of the diff.
 */
const bookkeepingFields = new Set(['stx', 'seq', 'path']);

/**
 * An update as CDC records it; a product's soft delete becomes a `delete` carrying the tombstone and the row before it.
 * @returns null for an update of `bookkeepingFields` or `updatedAt` alone, of a tombstone, or by CDC's embedding strip.
 * @throws When the update carries no old row, which a table with REPLICA IDENTITY FULL always sends.
 */
export function parseUpdate(tableMeta: TableMeta, message: Pgoutput.MessageUpdate): ParseMessageResult | null {
  if (!message.old) throw new Error(`An update of ${message.relation.name} carries no old row: the table needs REPLICA IDENTITY FULL`);
  const rowData = convertRowKeys(message.new, tableMeta.columnNameMap);
  const oldRowData = convertRowKeys(message.old, tableMeta.columnNameMap);

  const changedFields = getChangedFields(oldRowData, rowData).filter((field) => !bookkeepingFields.has(field));

  // A write that changes no field still moves updatedAt.
  if (changedFields.every((field) => field === 'updatedAt')) return null;

  if (isTombstone(oldRowData) && isTombstone(rowData)) return null;

  if (isTombstone(rowData) && isProduct(tableMeta.type)) {
    const activity = createActivity(tableMeta, rowData, 'delete');
    return { activity, rowData: stripRowData(tableMeta, rowData), oldRowData: stripRowData(tableMeta, oldRowData), movedFrom: null, tableMeta };
  }

  // CDC's own strip of an embedding column carries no user mutation.
  if (isReferenceStripWrite(tableMeta.type, changedFields)) return null;

  const activity = createActivity(tableMeta, rowData, 'update', changedFields);
  activity.changes = changesOf(tableMeta, oldRowData, rowData);

  // Only the ancestor path tells a move: a channel's own id never changes in an update.
  const oldLocation = hierarchy.computeProductPath(tableMeta.type, oldRowData);
  const newLocation = hierarchy.computeProductPath(tableMeta.type, rowData);
  const moved = oldLocation !== null && newLocation !== null && oldLocation !== newLocation;
  const movedFrom = moved ? pickPermissionRowData(oldRowData) : null;

  // Stripped after the diff: nothing downstream reads the large columns.
  return {
    activity,
    rowData: stripRowData(tableMeta, rowData),
    oldRowData: stripRowData(tableMeta, oldRowData),
    movedFrom,
    tableMeta,
  };
}
