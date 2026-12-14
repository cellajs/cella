// review:unreviewed

import { stxSchema } from 'shared/sync/stx';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import type { RowData } from '../types';

/** An activity carries no `replayed`: the flag decides a write, which the row already holds. */
const storedStxSchema = stxSchema.omit({ replayed: true });

/** The `stx` JSONB column of a product row; null for a channel row, which has none, or a malformed value. */
export function stxOf(row: RowData): StxBase | null {
  return storedStxSchema.safeParse(row.stx).data ?? null;
}
