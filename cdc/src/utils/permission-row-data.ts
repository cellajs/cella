// review status:unreviewed

import { type PermissionRowData, permissionRowDataSchema } from 'shared/sync/permission-row-data';
import type { CdcRowData, RowData } from '../types';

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
