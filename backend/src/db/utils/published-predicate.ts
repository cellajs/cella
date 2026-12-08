import { and, eq, getColumns, isNotNull, isNull, type SQL } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';

/** Type guard: the table declares the opt-in `publishedAt` draft column. */
export const hasPublishedAt = (table: AnyPgTable): table is AnyPgTable & { publishedAt: PgColumn } => 'publishedAt' in table;

/** For collection, delta and catchup reads: excludes drafts for everyone, the author included. */
export function publishedRowsPredicate(table: AnyPgTable): SQL | undefined {
  return hasPublishedAt(table) ? isNotNull(table.publishedAt) : undefined;
}

/** The actor's own drafts, which no list holds. Undefined for a table without drafts or without `createdBy`. */
export function ownDraftsPredicate(table: AnyPgTable, actorId: string): SQL | undefined {
  if (!hasPublishedAt(table)) return undefined;
  const { createdBy } = getColumns(table) as Record<string, PgColumn | undefined>;
  return createdBy && and(isNull(table.publishedAt), eq(createdBy, actorId));
}
