// review:unreviewed

import { index, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { type AccessScope, accessScopes } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { writerColumn } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable, enumListCheck } from '#/db/utils/define-table';
import type { ActorId } from '#/db/utils/ids';
import { servedColumns } from '#/db/utils/served-columns';
import { tenantForeignKey } from '#/db/utils/tenant-foreign-key';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';
import { organizationsTable } from '#/modules/organization/organization-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';

/**
 * API keys of a service account; only the SHA-256 hash of a key is stored, and its `scopes` only narrow what the account can do.
 * Not under RLS: `machineGuard` looks a key up by hash before it knows the tenant.
 */
export const apiKeysTable = defineTable(
  'api_keys',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    actorId: uuid().notNull().$type<ActorId>(),
    organizationId: uuid()
      .notNull()
      .references(() => organizationsTable.id, { onDelete: 'cascade' }),
    name: varchar({ length: maxLength.field }).notNull(),
    /** The public part shown in the UI and logs: `<app>_sk_live_` plus the first characters of the secret. */
    prefix: varchar({ length: maxLength.field }).notNull(),
    hash: varchar({ length: maxLength.field }).notNull(),
    last4: varchar({ length: 4 }).notNull(),
    /** Mask over the actor's bindings; a key issued with `all` holds the scopes `accessScopes.offered` listed at issue. */
    scopes: varchar({ length: maxLength.field }).$type<AccessScope>().array().notNull(),
    /** Null: never expires. */
    expiresAt: isoTimestamp(),
    revokedAt: isoTimestamp(),
    revokedBy: writerColumn(),
    createdBy: writerColumn(),
    createdAt: timestampColumns.createdAt,
  },
  (table) => [
    enumListCheck('api_keys_scopes_check', table.scopes, accessScopes.all),
    uniqueIndex('api_keys_hash_idx').on(table.hash),
    index('api_keys_actor_id_idx').on(table.actorId),
    index('api_keys_organization_id_idx').on(table.organizationId),
    // The account is of the key's own organization: a key never acts with another tenant's bindings.
    tenantForeignKey(table, table.actorId, serviceAccountsTable),
  ],
);

// `revokedBy` stays in the table for the audit trail: a response identifies no writer by its raw id.
const { revokedBy: _revokedBy, ...responseColumns } = servedColumns(apiKeysTable);
/** Every column but the hash and `revokedBy`: what any response may carry. */
export const servedApiKeyColumns = responseColumns;

/** Includes the hash; use only in the guard. */
type UnsafeApiKeyModel = typeof apiKeysTable.$inferSelect;
export type InsertApiKeyModel = typeof apiKeysTable.$inferInsert;
export type ApiKeyModel = Omit<UnsafeApiKeyModel, 'hash' | 'revokedBy'>;
