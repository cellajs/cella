// review:unreviewed

import { type PermissionRowData, permissionRowDataSchema } from 'shared/sync/permission-row-data';
import type { CdcRowData, RowData, TableMeta } from '../types';

/** `snake_case` to `camelCase`; only an underscore before a lowercase letter goes. */
function snakeToCamel(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

/**
 * A row image under its table's camelCase property names; a column the schema lacks is converted from its snake_case name.
 * @throws When the row has no string `id`: every captured table has one.
 */
export function convertRowKeys(row: RowData, columnNameMap: Map<string, string>): CdcRowData {
  const result: RowData = {};
  for (const [key, value] of Object.entries(row)) {
    result[columnNameMap.get(key) ?? snakeToCamel(key)] = value;
  }
  if (typeof result.id !== 'string') throw new Error(`convertRowKeys: row missing "id" field`);
  return { ...result, id: result.id };
}

/** Expects a row with camelCase keys; null when the column holds no string. */
export function getStringValue(row: RowData, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

/** Whether a product row is soft-deleted; a delete whose row is a tombstone is a soft delete. */
export const isTombstone = (row: RowData): boolean => row.deletedAt != null;

/**
 * The old and new value of each recorded column a change moved; the rows need camelCase keys (`convertRowKeys`).
 * @param before - The row as it was; null for a create.
 * @param after - The row as it is; null for a delete.
 * @returns null when the change moved no recorded column.
 */
export function changesOf(tableMeta: TableMeta, before: RowData | null, after: RowData | null): Record<string, [unknown, unknown]> | null {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const column of tableMeta.recordedColumns) {
    const pair: [unknown, unknown] = [before?.[column] ?? null, after?.[column] ?? null];
    if (JSON.stringify(pair[0]) !== JSON.stringify(pair[1])) changes[column] = pair;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** Drops the table's stripped keys, which never cross to the API; call it after `changedFields` is computed. */
export function stripRowData(tableMeta: TableMeta, rowData: CdcRowData): CdcRowData {
  const { strippedKeys } = tableMeta;
  if (strippedKeys.size === 0) return rowData;
  const stripped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rowData)) {
    if (!strippedKeys.has(key)) stripped[key] = value;
  }
  return { ...stripped, id: rowData.id };
}

const permissionRowKeys: ReadonlySet<string> = new Set(Object.keys(permissionRowDataSchema.shape));

/** A row's permission columns and no content, for the product row a message carries and a moved row's old place. */
export function pickPermissionRowData(rowData: CdcRowData): PermissionRowData {
  const slim: RowData = {};
  for (const [key, value] of Object.entries(rowData)) {
    if (permissionRowKeys.has(key)) slim[key] = value;
  }
  // The columns match the schema once sent: a timestamp is a `Date` until the JSON makes it text.
  return slim as PermissionRowData;
}
