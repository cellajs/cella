// review status:unreviewed

import type { RowData } from '../types';

/** Whether a product row is soft-deleted; a delete whose row is a tombstone is a soft delete. */
export const isTombstone = (row: RowData): boolean => row.deletedAt != null;
