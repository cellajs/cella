import { isBoundRow, isUnpublishedDraft } from 'shared';
import type { RowData } from '../types';

/** Only live, published rows participate in entity counters and activity stamps, and no bound row: its host counts it. */
export function isCountableRow(entityType: string, row: RowData): boolean {
  return row.deletedAt == null && !isUnpublishedDraft(row) && !isBoundRow(entityType, row);
}
