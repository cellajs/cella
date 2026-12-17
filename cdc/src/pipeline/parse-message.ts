// review:unreviewed

import type { Pgoutput } from 'pg-logical-replication';
import type { ChannelIdColumns } from 'shared';
import type { PermissionRowData } from 'shared/sync/permission-row-data';
import type { ActivityModel } from '#/modules/activities/activities-db';
import type { unsentActivityColumns, WireActivity } from '#/modules/activities/activities-schema';
import { createActivity } from '../lib/create-activity';
import { tableRegistry } from '../table-registry';
import type { CdcRowData, RowData, TableMeta } from '../types';
import { convertRowKeys } from '../utils/convert-row-keys';
import { isTombstone } from '../utils/is-tombstone';
import { changesOf } from '../utils/recorded-changes';
import { stripRowData } from '../utils/strip-row-data';
import { parseUpdate } from './parse-update';

/** A change of a row, the one kind of message the parser reads. */
export type DmlMessage = Pgoutput.MessageInsert | Pgoutput.MessageUpdate | Pgoutput.MessageDelete;

/** An activity before its flush adds the id; it carries every channel id column, also one `activitiesTable` lacks. */
export type CdcActivity = Omit<WireActivity, 'id'> & Pick<ActivityModel, keyof typeof unsentActivityColumns> & ChannelIdColumns;

/** A change as the parser hands it on: its activity, its row and, for an update, the row as it was. */
export interface ParseMessageResult {
  activity: CdcActivity;
  rowData: CdcRowData;
  oldRowData: CdcRowData | null;
  /** For a row that moved: the permission fields it had, so the stream can drop subscribers who lost access. */
  movedFrom?: PermissionRowData | null;
  tableMeta: TableMeta;
}

function parseWholeRow(tableMeta: TableMeta, row: RowData | null, action: 'create' | 'delete'): ParseMessageResult {
  const rowData = convertRowKeys(row ?? {}, tableMeta.columnNameMap);
  const activity = createActivity(tableMeta, rowData, action);
  activity.changes = action === 'create' ? changesOf(tableMeta, null, rowData) : changesOf(tableMeta, rowData, null);
  return { activity, rowData: stripRowData(tableMeta, rowData), oldRowData: null, tableMeta };
}

/**
 * The change a row message describes, as CDC records it.
 * @returns null for an uncaptured table, the removal of a tombstone and an update that changed nothing a client holds.
 */
export function parseMessage(message: DmlMessage): ParseMessageResult | null {
  const tableMeta = tableRegistry.get(message.relation.name);
  if (!tableMeta) return null;

  switch (message.tag) {
    case 'insert':
      return parseWholeRow(tableMeta, message.new, 'create');
    case 'update':
      return parseUpdate(tableMeta, message);
    case 'delete': {
      // Skips retention's tombstone removal: clients got the delete as the tombstone, and counters never counted it.
      const removed = parseWholeRow(tableMeta, message.old, 'delete');
      return isTombstone(removed.rowData) ? null : removed;
    }
  }
}
