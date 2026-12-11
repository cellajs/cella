// review status:unreviewed

import type { RowData } from '../types';

/** Expects a row with camelCase keys; null when the column holds no string. */
export function getStringValue(row: RowData, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}
