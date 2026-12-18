// review:unreviewed

import { stxSchema } from 'shared/sync/stx';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import type { RowData } from '../types';

/** The `stx` JSONB column of a product row; null for a channel row, which has none, or a malformed value. */
export function stxOf(row: RowData): StxBase | null {
  return stxSchema.safeParse(row.stx).data ?? null;
}
