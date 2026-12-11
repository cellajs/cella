// review status:unreviewed

import type { CdcRowData, TableMeta } from '../types';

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
