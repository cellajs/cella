// review:unreviewed

import { boolean, index, snakeCase, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { membershipChannelColumns, membershipChannelForeignKeys, membershipChannelIdCheck } from '#/db/utils/channel-relation-columns';
import { tenantIdLength } from '#/db/utils/constraints';
import type { ServiceAccountId } from '#/db/utils/ids';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';

/** Whom a tab opens for: `members` hold a membership in its channel; `editors` may update the channel. */
export const ltiAudiences = ['members', 'editors'] as const;

export type LtiAudience = (typeof ltiAudiences)[number];

/** A channel's tab of an LTI tool; without RLS, like memberships, a request's organization scope isolates the rows. */
export const ltiResourceLinksTable = snakeCase.table(
  'lti_resource_links',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    tenantId: varchar({ length: tenantIdLength })
      .notNull()
      .references(() => tenantsTable.id),
    organizationId: uuid().notNull(),
    channelType: varchar({ enum: appConfig.channelEntityTypes }).notNull(),
    channelId: uuid().notNull(),
    ...membershipChannelColumns(),
    installationId: uuid()
      .notNull()
      .references(() => serviceAccountsTable.id, { onDelete: 'cascade' })
      .$type<ServiceAccountId>(),
    /** A tab switched off keeps its id, shows nowhere, launches nothing and lets the installation read no one. */
    enabled: boolean().notNull().default(true),
    audience: varchar({ enum: ltiAudiences }).notNull().default('members'),
    ...auditColumns(),
  },
  (table) => [
    uniqueIndex('lti_resource_links_channel_id_installation_id_idx').on(table.channelId, table.installationId),
    index('lti_resource_links_installation_id_idx').on(table.installationId),
    organizationForeignKey(table),
    ...membershipChannelForeignKeys(table),
    membershipChannelIdCheck('lti_resource_links', table),
  ],
);

export type LtiResourceLinkModel = typeof ltiResourceLinksTable.$inferSelect;
export type InsertLtiResourceLinkModel = typeof ltiResourceLinksTable.$inferInsert;
