// review:unreviewed

import type { Pgoutput } from 'pg-logical-replication';
import type { ChannelIdColumns } from 'shared';
import type { PermissionRowData } from 'shared/sync/permission-row-data';
import type { ActivityModel } from '#/modules/activities/activities-db';
import type { unsentActivityColumns, WireActivity } from '#/modules/activities/activities-schema';
import { createActivity } from '../lib/create-activity';
import { changesOf, getStringValue, isTombstone, rowImageOf, stripRowData } from '../lib/row-image';
import { tableRegistry } from '../table-registry';
import type { CdcRowData, RowData, TableMeta } from '../types';
import { parseUpdate } from './parse-update';

/** Row-level DML pgoutput message types handled by the parser. */
export type DmlMessage = Pgoutput.MessageInsert | Pgoutput.MessageUpdate | Pgoutput.MessageDelete;

/** Activity before flush assigns its id, including all channel id columns. */
export type CdcActivity = Omit<WireActivity, 'id'> & Pick<ActivityModel, keyof typeof unsentActivityColumns> & ChannelIdColumns;

/** Parsed row change: activity, stripped row image, optional prior row, and table metadata. */
export interface ParseMessageResult {
  activity: CdcActivity;
  rowData: CdcRowData;
  oldRowData: CdcRowData | null;
  /** Previous permission fields when a product row moved, for dropping subscribers who lost access. */
  movedFrom?: PermissionRowData | null;
  tableMeta: TableMeta;
}

/**
 * The organization of a changed row, read without parsing the row; a trigger keeps a row in its organization.
 * @returns Null for a row outside every organization.
 */
export function organizationIdOf(message: DmlMessage): string | null {
  const type = tableRegistry.get(message.relation.name)?.type;
  const row: RowData | null = message.tag === 'delete' ? message.old : message.new;
  // Organization and tenant rows have no `organization_id` column; their own id is the organization's.
  return row && getStringValue(row, type === 'organization' || type === 'tenant' ? 'id' : 'organization_id');
}

function parseWholeRow(tableMeta: TableMeta, row: RowData | null, action: 'create' | 'delete'): ParseMessageResult {
  const rowData = rowImageOf(tableMeta, row ?? {});
  const activity = createActivity(tableMeta, rowData, action);
  activity.changes = action === 'create' ? changesOf(tableMeta, null, rowData) : changesOf(tableMeta, rowData, null);
  return { activity, rowData: stripRowData(tableMeta, rowData), oldRowData: null, tableMeta };
}

/**
 * Parses a DML message into an activity and row image.
 * @returns Null for uncaptured tables, tombstone hard deletes, and no-op updates.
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
      // Skip hard deletes of tombstones: clients already received the soft delete and counters excluded them.
      const removed = parseWholeRow(tableMeta, message.old, 'delete');
      return isTombstone(removed.rowData) ? null : removed;
    }
  }
}
