// review status:unreviewed

import { bigint, bytea, index, primaryKey, snakeCase, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { tenantPolicy } from '#/db/rls-helpers';
import { tenantIdLength } from '#/db/utils/constraints';
import type { UserId } from '#/db/utils/ids';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { tenantsTable } from '#/modules/tenants/tenants-db';

/** Compacted base state, one row per document, kept across collab sessions until the entity's deletion retires it. */
export const yjsDocumentsTable = snakeCase.table(
  'yjs_documents',
  {
    entityType: varchar({ length: 50, enum: appConfig.productEntityTypes }).notNull(),
    entityId: uuid().notNull(),
    tenantId: varchar({ length: tenantIdLength })
      .notNull()
      .references(() => tenantsTable.id),
    organizationId: uuid().notNull(),
    state: bytea().notNull(),
    /** Names one seed by its bytes; a client whose document has another generation rebuilds from the server state. */
    generation: uuid().defaultRandom().notNull(),
    /** Stamped at seed, compaction and each minute of a collab session; the sweep reads a stale stamp as no session. */
    updatedAt: isoTimestamp().defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.entityType, table.entityId] }),
    index('idx_yjs_docs_tenant').on(table.tenantId),
    index('idx_yjs_docs_org').on(table.organizationId),
    organizationForeignKey(table),
    tenantPolicy('yjs_documents', table),
  ],
);

/** Append-only update log in arrival order, durable before broadcast; compaction deletes exactly the rows it read. */
export const yjsUpdatesTable = snakeCase.table(
  'yjs_updates',
  {
    id: bigint({ mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    entityType: varchar({ length: 50, enum: appConfig.productEntityTypes }).notNull(),
    entityId: uuid().notNull(),
    tenantId: varchar({ length: tenantIdLength })
      .notNull()
      .references(() => tenantsTable.id),
    organizationId: uuid().notNull(),
    /** The update's sender, credited with the materialized write; null for an outside write. */
    userId: uuid().$type<UserId>(),
    payload: bytea().notNull(),
    createdAt: isoTimestamp().defaultNow().notNull(),
  },
  (table) => [
    index('idx_yjs_updates_doc').on(table.entityType, table.entityId, table.id),
    index('idx_yjs_updates_tenant').on(table.tenantId),
    organizationForeignKey(table),
    tenantPolicy('yjs_updates', table),
  ],
);
