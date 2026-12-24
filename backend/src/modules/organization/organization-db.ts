// review:unreviewed

import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, jsonb, unique, varchar } from 'drizzle-orm/pg-core';
import { appConfig, type OrganizationFlags, type OrganizationSetupConfig } from 'shared';
import { channelColumns } from '#/db/utils/channel-columns';
import { channelConstraints } from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { tenantsTable } from '#/modules/tenants/tenants-db';

/** The unique key of an organization's slug, across tenants; `pgConstraintMap` maps a violation to `slug_exists`. */
export const organizationSlugKey = 'organizations_slug_key';

/** The channel entity every other channel nests under; its tenant holds no other organization and has its id. */
export const organizationsTable = defineTable(
  'organizations',
  {
    ...channelColumns('organization'),
    shortName: varchar({ length: maxLength.field }),
    regionCode: varchar({ length: maxLength.field }),
    timeZone: varchar({ length: maxLength.field }),
    defaultLanguageCode: varchar({ enum: appConfig.languageCodes }).notNull().default(appConfig.defaultLanguageCode),
    languageCodes: varchar({ enum: appConfig.languageCodes }).array().notNull().default([appConfig.defaultLanguageCode]),
    notificationEmail: varchar({ length: maxLength.field }),
    color: varchar({ length: maxLength.field }),
    websiteUrl: varchar({ length: maxLength.url }),
    welcomeText: varchar({ length: maxLength.html }),
    chatSupport: boolean().notNull().default(false),
    /** Any writer with update rights sets any key: an entitlement belongs in the tenant's `restrictions`. */
    organizationFlags: jsonb().$type<Partial<OrganizationFlags>>().notNull().default({}),
    /** Keys declared in `appConfig.defaultSetupConfig`; the same writers as `organizationFlags` set them. */
    setupConfig: jsonb().$type<Partial<OrganizationSetupConfig>>().notNull().default({}),
  },
  (table) => [
    // The organization's name in the URL (`/@slug`): lowercase and unique across tenants; a deleted tenant keeps it until removal.
    unique(organizationSlugKey).on(table.slug),
    check('organizations_slug_check', sql`${table.slug} = lower(${table.slug})`),
    // Its id is its tenant's, with no action: the tenant removal deletes the organization first, which takes every other tenant row.
    foreignKey({ columns: [table.id], foreignColumns: [tenantsTable.id] }),
    ...channelConstraints('organizations', table, 'organization'),
  ],
);

export type OrganizationModel = typeof organizationsTable.$inferSelect;
export type InsertOrganizationModel = typeof organizationsTable.$inferInsert;
