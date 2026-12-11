// review status:unreviewed

import { isNotNull, type SQL } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';

/** Type guard: the table declares the opt-in `publishedAt` draft column. */
export const hasPublishedAt = (table: AnyPgTable): table is AnyPgTable & { publishedAt: PgColumn } => 'publishedAt' in table;

/** Excludes drafts for every reader, their author included. */
export function publishedWhere(table: AnyPgTable): SQL | undefined {
  return hasPublishedAt(table) ? isNotNull(table.publishedAt) : undefined;
}
