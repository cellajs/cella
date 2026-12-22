// review:unreviewed

import { sql } from 'drizzle-orm';
import { check, index, jsonb, varchar } from 'drizzle-orm/pg-core';
import { tenantKindValues } from 'shared';
import { nanoidTenant, tenantIdPattern } from 'shared/utils/nanoid';
import { auditColumns } from '#/db/utils/audit-columns';
import { tenantIdLength } from '#/db/utils/constraints';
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
    id: varchar({ length: tenantIdLength }).primaryKey().$defaultFn(nanoidTenant),
    /** Kinds in `appConfig.tenantKinds`: a system admin sets `test`, and only `createDemo` sets `demo`. */
    kind: varchar({ enum: tenantKindValues }).notNull().default('live'),
    status: varchar({ enum: tenantStatuses }).notNull().default('active'),
    /** Set by `updateTenant` when `status` changes; a deleted tenant is removed `deletedDays` later. */
    statusChangedAt: isoTimestamp().defaultNow().notNull(),
    /** When the tenant is removed with everything in it, in any status; null for no end. */
    expiresAt: isoTimestamp(),
    /** Merge patch overlaid on `appConfig.defaultRestrictions` at read time; empty default avoids baking config into migrations. */
    restrictions: jsonb().$type<MergePatch<Restrictions>>().notNull().default({}),
    /** Sign-in methods the tenant's members may use (empty = every enabled method); `tenantGuard` enforces them. */
    authMethods: jsonb().$type<AuthMethod[]>().notNull().default([]),
    ...auditColumns(),
  },
  (table) => [
    index('tenants_kind_index').on(table.kind),
    index('tenants_status_index').on(table.status),
    index('tenants_expires_at_index').on(table.expiresAt),
    index('tenants_created_at_index').on(table.createdAt.desc()),
    index('tenants_created_by_index').on(table.createdBy),
    check('tenants_demo_expires_check', sql`${table.kind} <> 'demo' OR ${table.expiresAt} IS NOT NULL`),
    // Every other `tenant_id` keys to this one, through its organization: the tenant policy's one comparison rests on it.
    check('tenants_id_check', sql`${table.id} ~ ${sql.raw(`'${tenantIdPattern.source}'`)}`),
  ],
);

/** A tenant as read, its stored restrictions laid over the config (`normalizeRestrictions`). */
export interface TenantModel extends Omit<typeof tenantsTable.$inferSelect, 'restrictions'> {
  restrictions: Restrictions;
}
export type InsertTenantModel = typeof tenantsTable.$inferInsert;
