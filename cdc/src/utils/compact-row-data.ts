import type { CdcRowData, TableMeta } from '../types';

/** Drops the table's stripped keys, which never cross to the API; call it after `changedFields` is computed. */
export function compactRowData(tableMeta: TableMeta, rowData: CdcRowData): CdcRowData {
  const { strippedKeys } = tableMeta;
  if (strippedKeys.size === 0) return rowData;
  const slim: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rowData)) {
    if (!strippedKeys.has(key)) slim[key] = value;
  }
  return { ...slim, id: rowData.id };
}
