// review status:unreviewed

import { isBoundRow, isUnpublishedDraft } from 'shared';
import type { RowData } from '../types';

/** Live, published rows count in entity counters and activity stamps, except a bound row: its host counts it. */
export function isCountableRow(entityType: string, row: RowData): boolean {
  return row.deletedAt == null && !isUnpublishedDraft(row) && !isBoundRow(entityType, row);
}
