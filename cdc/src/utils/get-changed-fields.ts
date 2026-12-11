// review status:unreviewed

import type { RowData } from '../types';

/** Columns whose value differs between two row images; both need camelCase keys from `convertRowKeys`. */
export function getChangedFields(oldRow: RowData, newRow: RowData): string[] {
  const changedFields: string[] = [];

  for (const key of Object.keys(newRow)) {
    const oldValue = oldRow[key];
    const newValue = newRow[key];

    // JSON comparison covers objects and arrays.
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      changedFields.push(key);
    }
  }

  return changedFields;
}
