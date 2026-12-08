import { and, eq, getColumns, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';

/** Type guard: the table declares the opt-in `publishedAt` draft column. */
export const hasPublishedAt = (table: AnyPgTable): table is AnyPgTable & { publishedAt: PgColumn } => 'publishedAt' in table;

/** For collection, delta and catchup reads: excludes drafts for everyone, the author included. */
export function publishedRowsPredicate(table: AnyPgTable): SQL | undefined {
  return hasPublishedAt(table) ? isNotNull(table.publishedAt) : undefined;
}

/**
 * The engine's product draft rule in SQL: published rows, plus the actor's own drafts. Undefined for a table without
 * drafts. A table without `createdBy` shows its drafts to nobody.
 */
export function draftVisibleRowsPredicate(table: AnyPgTable, actorId: string): SQL | undefined {
  if (!hasPublishedAt(table)) return undefined;
  const { createdBy } = getColumns(table) as Record<string, PgColumn | undefined>;
  if (!createdBy) return isNotNull(table.publishedAt);
  return or(isNotNull(table.publishedAt), eq(createdBy, actorId));
}

/** The actor's own drafts, which no list holds. Undefined for a table without drafts or without `createdBy`. */
export function ownDraftsPredicate(table: AnyPgTable, actorId: string): SQL | undefined {
  if (!hasPublishedAt(table)) return undefined;
  const { createdBy } = getColumns(table) as Record<string, PgColumn | undefined>;
  return createdBy && and(isNull(table.publishedAt), eq(createdBy, actorId));
}
