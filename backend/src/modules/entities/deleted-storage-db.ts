// review:unreviewed

import { bigint, boolean, jsonb, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenantIdLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { timestampColumns } from '#/db/utils/timestamp-columns';

/** Queue of external storage references recorded by entity delete/update triggers, outside RLS and CDC. */
export const deletedStorageTable = defineTable('deleted_storage', {
  id: bigint({ mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
  entityType: varchar({ length: 50 }).notNull(),
  entityId: uuid().notNull(),
  /** Null for user rows, which have no tenant. */
  tenantId: varchar({ length: tenantIdLength }),
  /** Organization's own id for organization rows; null for users. */
  organizationId: uuid(),
  /** Snapshot of the row's storage columns (`storage-columns.ts`). */
  storage: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  /** True when files were replaced on an existing row; cleanup skips retiring its Yjs document. */
  replaced: boolean().notNull().default(false),
  createdAt: timestampColumns.createdAt,
});

export type DeletedStorageModel = typeof deletedStorageTable.$inferSelect;
