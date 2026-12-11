// review status:unreviewed

import { type AnyPgTable, type PgColumn, uuid } from 'drizzle-orm/pg-core';
import type { ActorId } from '#/db/utils/ids';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { actorsTable } from '#/modules/actors/actors-db';

/** References the writing actor, a user or a service account; null once that actor is deleted. */
export const writerColumn = () =>
  uuid()
    .references(() => actorsTable.id, { onDelete: 'set null' })
    .$type<ActorId>();

/** Who wrote a row and when; every write moves `updatedAt` and `updatedBy`, only through `updateStamps()`. */
export const auditColumns = () => ({
  createdAt: isoTimestamp().defaultNow().notNull(),
  createdBy: writerColumn(),
  updatedAt: isoTimestamp(),
  updatedBy: writerColumn(),
});

/** Tombstone of a synced product row, set by `deleteStamps()`: the row stays for caches to drop on a range read. */
export const tombstoneColumns = () => ({ deletedAt: isoTimestamp(), deletedBy: writerColumn() });

/** Whether the table carries `tombstoneColumns`: its live rows have a null `deletedAt`. */
export const hasDeletedAt = <T extends AnyPgTable>(table: T): table is T & { deletedAt: PgColumn } => 'deletedAt' in table;
