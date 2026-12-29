// review:unreviewed

import { bigint, integer, jsonb, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

/** Singleton row id for `sync_state`. */
export const syncStateId = 'sync';

/** Single counter discrepancy found when verifying sync counters against tables. */
export interface SyncCorrection {
  channelId: string;
  key: string;
  /** Stored counter value adjusted for changes captured during the recount. */
  stored: number;
  /** Exact count read from the tables. */
  counted: number;
}

/** Active rebuild marker; a CDC process that finds one it does not hold open restarts that rebuild before it reads the stream. */
export interface SyncFence {
  /** Logical WAL message id emitted after the snapshot; its arrival clears the fence. */
  id: string;
  /** The organizations of the rebuild; null when it covers every organization. */
  organizationIds: string[] | null;
}

/**
 * Singleton table of the sync counter rebuilds. `generation` is the last number given out: a rebuild takes the next one (at
 * least epoch minutes) and writes it on the counter row of each organization it covers, whose clients then start over.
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
  /** The organizations the rebuild covered; null when it covered every organization. */
  organizationIds: uuid().array(),
  generation: integer().notNull(),
});

/**
 * Sentinel table written at the start of a bulk write; CDC skips per-row activity and rebuilds sync counters on commit.
 * Writable only by the database owner login.
 */
export const syncBulkWritesTable = defineTable('sync_bulk_writes', {
  id: uuid().primaryKey().defaultRandom(),
  /** Identifier recorded on the rebuild incident (`migrate:<name>` for migrations), or the name of a backfill. */
  label: varchar({ length: maxLength.field }).notNull(),
  /**
   * Set by a backfill batch: the last row it converted, where the next batch starts (`runBackfill`).
   * CDC rebuilds nothing for a transaction that opens with such a row and only updates rows.
   */
  lastId: uuid(),
  createdAt: isoTimestamp().notNull().defaultNow(),
});
