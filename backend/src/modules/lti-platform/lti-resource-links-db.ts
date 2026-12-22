// review:unreviewed

import { boolean, index, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { membershipChannelColumns, membershipChannelForeignKeys, membershipChannelIdCheck } from '#/db/utils/channel-relation-columns';
import { tenantIdLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { ServiceAccountId } from '#/db/utils/ids';
import { tenantForeignKey } from '#/db/utils/tenant-foreign-key';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';

/** Whom a tab opens for: `members` hold a membership in its channel; `editors` may update the channel. */
export const ltiAudiences = ['members', 'editors'] as const;

export type LtiAudience = (typeof ltiAudiences)[number];

/** A channel's tab of an LTI tool; without RLS, like memberships, a request's organization scope isolates the rows. */
export const ltiResourceLinksTable = defineTable(
  'lti_resource_links',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    tenantId: varchar({ length: tenantIdLength }).notNull(),
    organizationId: uuid().notNull(),
    channelType: varchar({ enum: appConfig.channelEntityTypes }).notNull(),
    channelId: uuid().notNull(),
    ...membershipChannelColumns(),
    installationId: uuid().notNull().$type<ServiceAccountId>(),
    /** A tab switched off keeps its id, shows nowhere, launches nothing and lets the installation read no one. */
    enabled: boolean().notNull().default(true),
    audience: varchar({ enum: ltiAudiences }).notNull().default('members'),
    ...auditColumns(),
  },
  (table) => [
    uniqueIndex('lti_resource_links_channel_id_installation_id_idx').on(table.channelId, table.installationId),
    index('lti_resource_links_installation_id_idx').on(table.installationId),
    // The installation is of the link's own tenant: a launch never sends a channel's members to another tenant's tool.
    tenantForeignKey(table, table.installationId, serviceAccountsTable),
    ...membershipChannelForeignKeys(table),
    membershipChannelIdCheck('lti_resource_links', table),
  ],
);

export type LtiResourceLinkModel = typeof ltiResourceLinksTable.$inferSelect;
export type InsertLtiResourceLinkModel = typeof ltiResourceLinksTable.$inferInsert;
