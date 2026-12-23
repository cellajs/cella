// review:unreviewed

import { bigint, integer, jsonb, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

/** Singleton row id for `sync_state`. */
export const syncStateId = 'sync';

/** Single counter discrepancy found when verifying sync counters against tables. */
export interface SyncCorrection {
  channelKey: string;
  key: string;
  /** Stored counter value adjusted for changes captured during the recount. */
  stored: number;
  /** Exact count read from the tables. */
  counted: number;
}

/** Active rebuild marker; if present on CDC startup, the interrupted rebuild restarts. */
export interface SyncFence {
  /** Logical WAL message id emitted after the snapshot; its arrival clears the fence. */
  id: string;
}

/**
 * Singleton table tracking the current sync counter generation; clients with a different generation trigger a full reset.
 * Generation advances on each rebuild (at least epoch minutes) to distinguish counter states.
 */
export const syncStateTable = defineTable('sync_state', {
  id: varchar({ length: maxLength.field }).primaryKey().default(syncStateId),
  generation: integer().notNull().default(1),
  requested: varchar({ enum: ['verify', 'rebuild'] }),
  /** Timestamp of the last completed CDC request; rebuild times are recorded on `sync_incidents`. */
  respondedAt: isoTimestamp(),
  fence: jsonb().$type<SyncFence>(),
});

/** Audit log of sync counter rebuilds from tables. */
export const syncIncidentsTable = defineTable('sync_incidents', {
  id: uuid().primaryKey().defaultRandom(),
  createdAt: isoTimestamp().notNull().defaultNow(),
  /** For `bulk_write`, `error` holds the `sync_bulk_writes` label or `oversized:<count>`. */
  reason: varchar({ enum: ['requested', 'lost_slot', 'lost_counters', 'wrong_counters', 'interrupted', 'bulk_write'] }).notNull(),
  /** For `lost_slot`: WAL position CDC resumed from, or null when subscription failed. */
  positionFrom: varchar({ length: maxLength.field }),
  error: text(),
  /** Transaction id and per-table change counts for a discarded transaction. */
  xid: bigint({ mode: 'number' }),
  discardedChanges: jsonb().$type<Record<string, number>>(),
  /** Commit time bounds where changes missed activity recording; null when only counters were affected. */
  unrecordedFrom: isoTimestamp(),
  unrecordedUntil: isoTimestamp(),
  corrections: jsonb().$type<SyncCorrection[]>().notNull().default([]),
  generation: integer().notNull(),
});

/**
 * Sentinel table written at the start of a bulk write; CDC skips per-row activity and rebuilds sync counters on commit.
 * Writable only by the database owner login.
 */
export const syncBulkWritesTable = defineTable('sync_bulk_writes', {
  id: uuid().primaryKey().defaultRandom(),
  /** Identifier recorded on the rebuild incident (`migrate:<name>` for migrations). */
  label: varchar({ length: maxLength.field }).notNull(),
  createdAt: isoTimestamp().notNull().defaultNow(),
});
