// review:unreviewed

import { bigint, integer, jsonb, snakeCase, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { maxLength } from '#/db/utils/constraints';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

/** The id of the one row of `sync_state`. */
export const syncStateId = 'sync';

/** One counter key on which a verify found the books to differ from the tables. */
export interface SyncCorrection {
  channelKey: string;
  key: string;
  /** What the counter held, plus the changes the recount already saw. */
  stored: number;
  /** What the recount from the tables gave. */
  counted: number;
}

/** A rebuild the stream has not passed yet; when CDC finds one at its start, it was interrupted and rebuilds again. */
export interface SyncFence {
  /** Content of the logical message written after the snapshot; when it arrives, the stream has passed the rebuild. */
  id: string;
}

/**
 * The one row naming the generation of the books clients may trust; a client holding another generation refetches.
 * A generation grows at each rebuild, never below the clock in minutes, and only tells two states of the books apart.
 */
export const syncStateTable = snakeCase.table('sync_state', {
  id: varchar({ length: maxLength.field }).primaryKey().default(syncStateId),
  generation: integer().notNull().default(1),
  requested: varchar({ enum: ['verify', 'rebuild'] }),
  /** When CDC last answered a request; a rebuild's own moment is on its incident. */
  answeredAt: isoTimestamp(),
  fence: jsonb().$type<SyncFence>(),
});

/** One row per rebuild of the books from the tables: a rare failure leaves a record. */
export const syncIncidentsTable = snakeCase.table('sync_incidents', {
  id: uuid().primaryKey().defaultRandom(),
  createdAt: isoTimestamp().notNull().defaultNow(),
  /** For a `bulk_write`, `error` holds the label of its `sync_bulk_writes` row, or `oversized:<count>` past the size limit. */
  reason: varchar({ enum: ['requested', 'lost_slot', 'lost_counters', 'wrong_books', 'interrupted', 'bulk_write'] }).notNull(),
  /** For a lost slot: the position CDC read again from, null when the subscription failed, and the error. */
  positionFrom: varchar({ length: maxLength.field }),
  error: text(),
  /** For a discarded transaction: its id, and how many captured changes it had per table. */
  xid: bigint({ mode: 'number' }),
  discardedChanges: jsonb().$type<Record<string, number>>(),
  /** Commit times between which changes got no activity; null for a reason that loses counts, not activities. */
  unrecordedFrom: isoTimestamp(),
  unrecordedUntil: isoTimestamp(),
  corrections: jsonb().$type<SyncCorrection[]>().notNull().default([]),
  generation: integer().notNull(),
});

/**
 * A bulk write's first change: CDC records none of its changes and rebuilds the books at the commit.
 * Only the database owner writes it: no other login can hide its writes from the history.
 */
export const syncBulkWritesTable = snakeCase.table('sync_bulk_writes', {
  id: uuid().primaryKey().defaultRandom(),
  /** Names the transaction in its rebuild's incident; `migrate:<name>` for a migration. */
  label: varchar({ length: maxLength.field }).notNull(),
  createdAt: isoTimestamp().notNull().defaultNow(),
});
