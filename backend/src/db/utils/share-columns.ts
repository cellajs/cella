// review status:unreviewed

import { sql } from 'drizzle-orm';
import { boolean, check, type PgColumn, type PgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { shareCodeLength } from 'shared/share-link';
import { writerColumn } from '#/db/utils/audit-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

/**
 * The share of a product row, for a type with `visitorView()`: a visitor who presents `shareCode` reads the row.
 * `shareCode` is secret and `sharedBy` server-only; only `~share` and `~unshare` write these columns.
 */
export const shareColumns = () => ({
  /** Null when the row is not shared. */
  shareCode: varchar({ length: shareCodeLength }),
  /** Whether `shareCode` is set, checked by `shareConstraints`; a generated column would not replicate. */
  shared: boolean().notNull().default(false),
  sharedBy: writerColumn(),
  /** Null for a share without an end. */
  shareEndsAt: isoTimestamp(),
});

/** The unique share code index and the `shared` check, for the index list of a table with `shareColumns`. */
export const shareConstraints = (tableName: string, table: Record<'shareCode' | 'shared', PgColumn>) => [
  uniqueIndex(`${tableName}_share_code_index`).on(table.shareCode).where(sql`${table.shareCode} is not null`),
  check(`${tableName}_shared_check`, sql`${table.shared} = (${table.shareCode} is not null)`),
];

/** A product table with `shareColumns`. */
export type ShareTable = PgTable &
  Record<'id' | 'tenantId' | 'organizationId' | 'updatedAt' | 'updatedBy' | 'stx' | 'shareCode' | 'shared' | 'sharedBy' | 'shareEndsAt', PgColumn>;

/** Whether the table spreads `shareColumns`. */
export const hasShareColumns = (table: PgTable): table is ShareTable => 'shareCode' in table;
