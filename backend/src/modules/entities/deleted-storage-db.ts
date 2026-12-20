// review:unreviewed

import { bigint, boolean, jsonb, snakeCase, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenantIdLength } from '#/db/utils/constraints';
import { timestampColumns } from '#/db/utils/timestamp-columns';

/**
 * What a deleted entity row held outside its table, recorded by the entity tables' delete trigger on any delete,
 * and the files a replace took from a row that stays, recorded by a file table's update trigger.
 * Outside RLS and outside the CDC publication.
 */
export const deletedStorageTable = snakeCase.table('deleted_storage', {
  id: bigint({ mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
  entityType: varchar({ length: 50 }).notNull(),
  entityId: uuid().notNull(),
  /** Null for a user, which belongs to no tenant. */
  tenantId: varchar({ length: tenantIdLength }),
  /** The row's own id for an organization, null for a user. */
  organizationId: uuid(),
  /** The row's storage columns (`storage-columns.ts`) as it held them. */
  storage: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  /** True for the files of a row that stays: the cleanup deletes them and leaves the row's document. */
  replaced: boolean().notNull().default(false),
  createdAt: timestampColumns.createdAt,
});

export type DeletedStorageModel = typeof deletedStorageTable.$inferSelect;
