import { sql } from 'drizzle-orm';
import { boolean, check, type PgColumn, type PgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { shareCodeLength } from 'shared/share-link';
import { writerColumn } from '#/db/utils/audit-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

/**
 * The share of a product row, for a type that declares `visitorView()`: its link opens the row to a visitor who presents
 * `shareCode` (the `shared` row condition). `shareCode` is secret and `sharedBy` server-only (`secret-columns.ts`);
 * members read `shared` and `shareEndsAt`. Only `~share` and `~unshare` write them.
 */
export const shareColumns = () => ({
  /** Null when the row is not shared. */
  shareCode: varchar({ length: shareCodeLength }),
  /** Whether `shareCode` is set, which `shareConstraints` holds: a plain column, since replication publishes no generated one. */
  shared: boolean().notNull().default(false),
  sharedBy: writerColumn(),
  /** Null for a share without an end. */
  shareEndsAt: isoTimestamp(),
});

/**
 * A shareable table's unique share code, where set, and its `shared` check, named `<table>_share_code_index` and
 * `<table>_shared_check`: for a product table's index list beside `shareColumns`.
 */
export const shareConstraints = (tableName: string, table: Record<'shareCode' | 'shared', PgColumn>) => [
  uniqueIndex(`${tableName}_share_code_index`).on(table.shareCode).where(sql`${table.shareCode} is not null`),
  check(`${tableName}_shared_check`, sql`${table.shared} = (${table.shareCode} is not null)`),
];

/** A product table with `shareColumns`. */
export type ShareTable = PgTable &
  Record<'id' | 'tenantId' | 'organizationId' | 'updatedAt' | 'updatedBy' | 'stx' | 'shareCode' | 'shared' | 'sharedBy' | 'shareEndsAt', PgColumn>;

/** Type guard: the table spreads `shareColumns`. */
export const hasShareColumns = (table: PgTable): table is ShareTable => 'shareCode' in table;
