// review:unreviewed

import { entityIdColumnKey, hierarchy } from 'shared';
import { type PermissionRowData, permissionRowDataSchema } from 'shared/sync/permission-row-data';
import type { CdcRowData, RowData, TableMeta } from '../types';

/** Converts `snake_case` to `camelCase` (underscores before lowercase letters only). */
function snakeToCamel(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

/**
 * Maps a pgoutput row to camelCase keys using `columnNameMap` with `snakeToCamel` fallback.
 * @throws If the row lacks a string `id`.
 */
function convertRowKeys(row: RowData, columnNameMap: Map<string, string>): CdcRowData {
  const result: RowData = {};
  for (const [key, value] of Object.entries(row)) {
    result[columnNameMap.get(key) ?? snakeToCamel(key)] = value;
  }
  if (typeof result.id !== 'string') throw new Error(`convertRowKeys: row missing "id" field`);
  return { ...result, id: result.id };
}

/**
 * `convertRowKeys` for a captured table's row, with null for an ancestor id column it lacks: a change written before
 * the migration that added the column still waits in the WAL, and its row had no such ancestor.
 */
export function rowImageOf(tableMeta: TableMeta, row: RowData): CdcRowData {
  const image = convertRowKeys(row, tableMeta.columnNameMap);
  if (tableMeta.kind !== 'entity') return image;
  for (const ancestor of hierarchy.getOrderedAncestors(tableMeta.type)) image[entityIdColumnKey(ancestor)] ??= null;
  return image;
}

/** Returns string value for `key` on a camelCase row, or null. */
export function getStringValue(row: RowData, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

/** True when a product row is soft-deleted (`deletedAt` set). */
export const isTombstone = (row: RowData): boolean => row.deletedAt != null;

/**
 * Returns `[old, new]` pairs for changed `recordedColumns` on camelCase rows, or null if none changed.
 * @param before - Previous row image (null for creates).
 * @param after - New row image (null for deletes).
 */
export function changesOf(tableMeta: TableMeta, before: RowData | null, after: RowData | null): Record<string, [unknown, unknown]> | null {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const column of tableMeta.recordedColumns) {
    const pair: [unknown, unknown] = [before?.[column] ?? null, after?.[column] ?? null];
    if (JSON.stringify(pair[0]) !== JSON.stringify(pair[1])) changes[column] = pair;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** Strips `strippedKeys` before API delivery; call after computing `changedFields`. */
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

/** Extracts permission columns for product row messages and `movedFrom` payloads. */
export function pickPermissionRowData(rowData: CdcRowData): PermissionRowData {
  const slim: RowData = {};
  for (const [key, value] of Object.entries(rowData)) {
    if (permissionRowKeys.has(key)) slim[key] = value;
  }
  // Matches schema on wire after JSON serialization converts Date fields to ISO strings.
  return slim as PermissionRowData;
}
