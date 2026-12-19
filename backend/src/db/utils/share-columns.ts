// review:unreviewed

import { boolean, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import { writerColumn } from '#/db/utils/audit-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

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

/** A product table with `shareColumns`. */
export type ShareTable = PgTable &
  Record<'id' | 'tenantId' | 'organizationId' | 'updatedAt' | 'updatedBy' | 'stx' | 'linkCode' | 'shared' | 'sharedBy' | 'shareEndsAt', PgColumn>;

/** Whether the table spreads `shareColumns`. */
export const hasShareColumns = (table: PgTable): table is ShareTable => 'sharedBy' in table;
