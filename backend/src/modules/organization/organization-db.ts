import { boolean, index, jsonb, snakeCase, unique, varchar } from 'drizzle-orm/pg-core';
import { appConfig, type Language, type OrganizationFlags, type OrganizationSetupConfig } from 'shared';
import { channelColumns, channelSlugConstraints } from '#/db/utils/channel-columns';
import { maxLength } from '#/db/utils/constraints';

/** The channel entity every other channel nests under. Each organization belongs to exactly one tenant, which holds no other. */
export const organizationsTable = snakeCase.table(
  'organizations',
  {
    ...channelColumns('organization'),
    shortName: varchar({ length: maxLength.field }),
    regionCode: varchar({ length: maxLength.field }),
    timeZone: varchar({ length: maxLength.field }),
    defaultLanguageCode: varchar({ enum: appConfig.languageCodes }).notNull().default(appConfig.defaultLanguageCode),
    languageCodes: jsonb().$type<Language[]>().notNull().default([appConfig.defaultLanguageCode]),
    notificationEmail: varchar({ length: maxLength.field }),
    color: varchar({ length: maxLength.field }),
    websiteUrl: varchar({ length: maxLength.url }),
    welcomeText: varchar({ length: maxLength.html }),
    chatSupport: boolean().notNull().default(false),
    /**
     * Per-org switches declared in `appConfig.defaultOrganizationFlags`, stored sparse: reads merge the defaults, so a
     * new flag needs no backfill. An organization admin or a service account with update rights sets any key, so no
     * entitlement hangs on it: that belongs in the tenant's `restrictions`.
     */
    organizationFlags: jsonb().$type<Partial<OrganizationFlags>>().notNull().default({}),
    /** Per-org setup config declared in `appConfig.defaultSetupConfig`, stored sparse and set by the same writers as organizationFlags. */
    setupConfig: jsonb().$type<Partial<OrganizationSetupConfig>>().notNull().default({}),
  },
  (table) => [
    index('organizations_name_index').on(table.name.desc()),
    index('organizations_created_at_index').on(table.createdAt.desc()),
    // 1 tenant = 1 organization: the hard backstop for the guard in create-organizations, and it serves tenant_id lookups.
    unique('organizations_tenant_id_key').on(table.tenantId),
    index('organizations_created_by_index').on(table.createdBy),
    index('organizations_updated_by_index').on(table.updatedBy),
    // Compound unique for composite FK targets (memberships, products reference this)
    unique('organizations_tenant_id_unique').on(table.tenantId, table.id),
    ...channelSlugConstraints('organizations', table),
  ],
);

export type OrganizationModel = typeof organizationsTable.$inferSelect;
export type InsertOrganizationModel = typeof organizationsTable.$inferInsert;
