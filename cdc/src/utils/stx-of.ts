// review status:unreviewed

import { isRecord } from 'shared/utils/as-record';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import type { RowData } from '../types';

/** The `stx` JSONB column of a product row; null for a channel row, which has none, or a malformed value. */
export function stxOf(row: RowData): StxBase | null {
  const stx = row.stx;

  if (!isRecord(stx) || typeof stx.mutationId !== 'string' || typeof stx.sourceId !== 'string') return null;

  const timestamps = isRecord(stx.fieldTimestamps) ? Object.entries(stx.fieldTimestamps) : [];
  return {
    mutationId: stx.mutationId,
    sourceId: stx.sourceId,
    fieldTimestamps: Object.fromEntries(timestamps.filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
  };
}
