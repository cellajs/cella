// review status:unreviewed

import { boolean, index, integer, primaryKey, snakeCase, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { membershipChannelColumns, membershipChannelForeignKeys, membershipChannelIdCheck } from '#/db/utils/channel-relation-columns';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { connectionsTable } from '#/modules/connections/connections-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';

/** Why the last member import of a context stopped short. */
export const ltiImportIssues = [
  'register_again',
  'address_refused',
  'scope_not_granted',
  'token_refused',
  'members_refused',
  'retrying',
  'failed',
  'too_many_members',
  'unreadable_members',
  'member_limit',
  'no_role',
  'inactive',
] as const;
export type LtiImportIssue = (typeof ltiImportIssues)[number];

/** An LTI context of a platform and the channel it maps to; a tenant table outside RLS, like memberships. */
export const ltiContextsTable = snakeCase.table(
  'lti_contexts',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    tenantId: varchar({ length: tenantIdLength })
      .notNull()
      .references(() => tenantsTable.id),
    organizationId: uuid().notNull(),
    /** The platform's issuer: a context id is unique only within it. */
    issuer: varchar({ length: maxLength.field }).notNull(),
    /** The connection that launched it last; null once that connection is deleted, until another one launches it. */
    connectionId: uuid().references(() => connectionsTable.id, { onDelete: 'set null' }),
    /** The platform's context id, at most 255 characters (LTI Core 1.3, section 5.4.1). */
    contextId: varchar({ length: maxLength.field }).notNull(),
    label: varchar({ length: maxLength.field }),
    title: varchar({ length: maxLength.field }),
    channelType: varchar({ enum: appConfig.channelEntityTypes }).notNull(),
    channelId: uuid().notNull(),
    /** The context's NRPS member list address, from the last launch that named a trusted address; null before. */
    membershipsUrl: varchar({ length: maxLength.url }),
    /** When the last member import ran; null before the first. */
    importRanAt: isoTimestamp(),
    /** How many people the last member import read from the platform. */
    importReadCount: integer(),
    /** Null when the last member import read and wrote everyone. */
    importIssue: varchar({ enum: ltiImportIssues }),
    ...membershipChannelColumns(),
    ...auditColumns(),
  },
  (table) => [
    // Unique per issuer (LTI Core 1.3, 5.4.1): a context under two deployments maps to one channel.
    uniqueIndex('lti_contexts_tenant_id_issuer_context_id_idx').on(table.tenantId, table.issuer, table.contextId),
    index('lti_contexts_connection_id_idx').on(table.connectionId),
    index('lti_contexts_channel_id_idx').on(table.channelId),
    organizationForeignKey(table),
    ...membershipChannelForeignKeys(table),
    membershipChannelIdCheck('lti_contexts', table),
  ],
);

export type LtiContextModel = typeof ltiContextsTable.$inferSelect;
export type InsertLtiContextModel = typeof ltiContextsTable.$inferInsert;

/**
 * The memberships an LTI context gave; a membership without a row here is never ended by a member list.
 * `updatedAt` (else `createdAt`) is the last admission: a complete read ends only rows admitted before it began.
 */
export const ltiContextMembershipsTable = snakeCase.table(
  'lti_context_memberships',
  {
    contextId: uuid()
      .notNull()
      .references(() => ltiContextsTable.id, { onDelete: 'cascade' }),
    membershipId: uuid()
      .notNull()
      .references(() => membershipsTable.id, { onDelete: 'cascade' }),
    /** True once an import of the member list admitted the person: only then may a later list end the membership. */
    listed: boolean().notNull().default(false),
    ...auditColumns(),
  },
  (table) => [
    primaryKey({ columns: [table.contextId, table.membershipId] }),
    index('lti_context_memberships_membership_id_idx').on(table.membershipId),
  ],
);
