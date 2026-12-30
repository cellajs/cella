// review:unreviewed

import { jsonb, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { ServiceAccountId } from '#/db/utils/ids';
import { actorsTable } from '#/modules/actors/actors-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';

/** `pending`: an installed LTI tool an admin has not approved yet; only its approval or rejection ends that state. */
export const serviceAccountStatuses = ['pending', 'active', 'disabled'] as const;

/**
 * The actor an API key runs as; disabled, never deleted, except an installed LTI tool's, deleted with its registration.
 * Outside RLS: `machineGuard` resolves an account before any transaction specifies a tenant.
 */
export const serviceAccountsTable = defineTable(
  'service_accounts',
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(generateId)
      .references(() => actorsTable.id, { onDelete: 'cascade' })
      .$type<ServiceAccountId>(),
    organizationId: uuid()
      .notNull()
      .references(() => organizationsTable.id, { onDelete: 'cascade' }),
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
    // `updatedBy` identifies who last changed name or status; disabling is the security-relevant act here.
    ...auditColumns(),
  },
  (table) => [
    // The target of the composite keys that name an account; its start serves a read by organization.
    unique('service_accounts_organization_id_unique').on(table.organizationId, table.id),
    uniqueIndex('service_accounts_oauth_client_idx').on(table.organizationId, table.oauthClientId),
    uniqueIndex('service_accounts_connection_id_idx').on(table.connectionId),
  ],
);

export type ServiceAccountModel = typeof serviceAccountsTable.$inferSelect;
export type InsertServiceAccountModel = typeof serviceAccountsTable.$inferInsert;

/** A service account as a response carries it: `connectionId` is null for every account an admin may see. */
export const servedServiceAccount = <T extends Pick<ServiceAccountModel, 'connectionId'>>({ connectionId, ...served }: T) => served;
