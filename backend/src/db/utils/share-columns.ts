// review:unreviewed

import { and, eq, gt, isNull, lte, or, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, boolean, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import { writerColumn } from '#/db/utils/audit-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { getIsoDate } from '#/utils/iso-date';

/**
 * The share of a product row, for a type with `visitorView()`: while `shared` is set, a visitor who presents the row's link code reads the row.
 * `sharedBy` is server-only; only `~share` and `~unshare` write these columns.
 */
export const shareColumns = () => ({
  shared: boolean().notNull().default(false),
  /** Null when the row is not shared. */
  sharedBy: writerColumn(),
  /** Null for a share without an end. */
  shareEndsAt: isoTimestamp(),
});

/** A product table with `shareColumns`; the columns a share is decided on carry their data type into a select. */
export type ShareTable = PgTable &
  Record<'organizationId' | 'updatedAt' | 'updatedBy' | 'linkCode' | 'shared' | 'sharedBy', PgColumn> & {
    id: AnyPgColumn<{ data: string; notNull: true }>;
    createdBy: AnyPgColumn<{ data: string; notNull: false }>;
    shareEndsAt: AnyPgColumn<{ data: string; notNull: false }>;
  };

/** Whether the table spreads `shareColumns`. */
export const hasShareColumns = (table: PgTable): table is ShareTable => 'sharedBy' in table;

/**
 * The list filter of `sharedQuerySchema`: rows whose link opens to a visitor now, or with `false` every other row.
 * It compares a share's end with the clock, as `matchesRowCondition` does: an ended share keeps `shared` set.
 * @returns undefined when the list request omits `shared`.
 */
export function sharedQueryWhere(table: ShareTable, shared: boolean | undefined): SQL | undefined {
  if (shared === undefined) return undefined;
  const now = getIsoDate();
  return shared
    ? and(eq(table.shared, true), or(isNull(table.shareEndsAt), gt(table.shareEndsAt, now)))
    : or(eq(table.shared, false), lte(table.shareEndsAt, now));
}
