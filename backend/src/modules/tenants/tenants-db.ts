// review:unreviewed

import { sql } from 'drizzle-orm';
import { check, index, jsonb, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenantKindValues } from 'shared';
import { auditColumns } from '#/db/utils/audit-columns';
import { defineTable } from '#/db/utils/define-table';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import type { AuthMethod } from '#/modules/auth/core';
import type { Restrictions } from '#/modules/tenants/tenants-schema';
import type { MergePatch } from '#/utils/merge-patch';

export const tenantStatuses = ['active', 'suspended', 'deleted'] as const;

/** Top-level isolation boundary for RLS. System resource, not an entity. */
export const tenantsTable = defineTable(
  'tenants',
  {
    /** The id of its one organization, which `createTenant` inserts with it. */
    id: uuid().primaryKey(),
    /** Kinds in `appConfig.tenantKinds`: a system admin sets `test`, and only `createDemo` sets `demo`. */
    kind: varchar({ enum: tenantKindValues }).notNull().default('live'),
    status: varchar({ enum: tenantStatuses }).notNull().default('active'),
    /** Set by `updateTenant` when `status` changes; a deleted tenant is removed `deletedDays` later. */
    statusChangedAt: isoTimestamp().defaultNow().notNull(),
    /** When the tenant is removed with everything in it, in any status; null for no end. */
    expiresAt: isoTimestamp(),
    /** Merge patch overlaid on `appConfig.defaultRestrictions` at read time; empty default avoids baking config into migrations. */
    restrictions: jsonb().$type<MergePatch<Restrictions>>().notNull().default({}),
    /**
     * Sign-in methods the tenant's members may use (empty = every enabled method); `tenantGuard` enforces them.
     * No CHECK: the list of methods is the auth module's, which a table file outside it cannot import (`auth-boundary.test.ts`).
     */
    authMethods: varchar().$type<AuthMethod>().array().notNull().default([]),
    ...auditColumns(),
  },
  (table) => [
    // Most tenants have no end.
    index('tenants_expires_at_index').on(table.expiresAt).where(sql`${table.expiresAt} is not null`),
    index('tenants_created_at_index').on(table.createdAt),
    index('tenants_created_by_index').on(table.createdBy),
    check('tenants_demo_expires_check', sql`${table.kind} <> 'demo' OR ${table.expiresAt} IS NOT NULL`),
  ],
);

/** A tenant as read, its stored restrictions laid over the config (`normalizeRestrictions`). */
export interface TenantModel extends Omit<typeof tenantsTable.$inferSelect, 'restrictions'> {
  restrictions: Restrictions;
}
export type InsertTenantModel = typeof tenantsTable.$inferInsert;
