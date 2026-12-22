// review:unreviewed

import { index, jsonb, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { ServiceAccountId } from '#/db/utils/ids';
import { actorsTable } from '#/modules/actors/actors-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';
import { tenantsTable } from '#/modules/tenants/tenants-db';

/** `pending`: an installed LTI tool an admin has not approved yet; only its approval or rejection ends that state. */
export const serviceAccountStatuses = ['pending', 'active', 'disabled'] as const;

/**
 * The actor an API key runs as; disabled, never deleted, except an installed LTI tool's, deleted with its registration.
 * Outside RLS: `machineGuard` resolves an account before any transaction names a tenant.
 */
export const serviceAccountsTable = defineTable(
  'service_accounts',
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(generateId)
      .references(() => actorsTable.id, { onDelete: 'cascade' })
      .$type<ServiceAccountId>(),
    tenantId: varchar({ length: tenantIdLength })
      .notNull()
      .references(() => tenantsTable.id, { onDelete: 'cascade' }),
    name: varchar({ length: maxLength.field }).notNull(),
    status: varchar({ enum: serviceAccountStatuses }).notNull().default('active'),
    bindings: jsonb().$type<RoleBinding[]>().notNull().default([]),
    /** Set when this account installs a registered app in this tenant; the app's consents hang off this account. */
    oauthClientId: varchar({ length: maxLength.field }).references(() => oauthClientsTable.id, { onDelete: 'cascade' }),
    /**
     * Set when an LTI connection writes as this account: no admin manages it and it takes no API key.
     * No foreign key: the id stays after the connection's delete, which disables the account.
     */
    connectionId: uuid(),
    // `updatedBy` names who last changed name or status; disabling is the security-relevant act here.
    ...auditColumns(),
  },
  (table) => [
    index('service_accounts_tenant_id_idx').on(table.tenantId),
    // The target of the composite tenant keys that name an account.
    unique('service_accounts_tenant_id_unique').on(table.tenantId, table.id),
    uniqueIndex('service_accounts_oauth_client_idx').on(table.tenantId, table.oauthClientId),
    uniqueIndex('service_accounts_connection_id_idx').on(table.connectionId),
  ],
);

export type ServiceAccountModel = typeof serviceAccountsTable.$inferSelect;
export type InsertServiceAccountModel = typeof serviceAccountsTable.$inferInsert;
