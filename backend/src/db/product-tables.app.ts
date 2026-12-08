import type { ProductEntityType } from 'shared';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import type { AppPartitionConfig, ResolvableTable, RuntimePrivilege, SweepRule } from '#/tables';

/**
 * Product tables by type as lazy getters (pinned; apps list theirs): the product half of the
 * registration `tables.ts` resolves into `entityTables`, which drives RLS grants, the CDC
 * publication, immutability triggers and activity tracking. Channels live in `channel-tables.app.ts`,
 * kept apart on purpose: product tables read that map while loading, so one map importing both
 * would be a load-order cycle under drizzle-kit's per-file loading. `satisfies` makes a missing
 * product a compile error.
 */
export const productTables = { attachment: () => attachmentsTable, bundle: () => bundlesTable } satisfies Record<
  ProductEntityType,
  () => ResolvableTable
>;

/** App tables to convert to range partitions; merged after cella's own entries in the partition migration. */
export const appPartitionConfigs: AppPartitionConfig[] = [];

/**
 * Privileges runtime_role holds on each app table outside RLS, merged over the template's map in the RLS migration: a
 * table no map names gets none, and the release verify refuses a privilege beyond it. Name only what runtime code uses.
 */
export const appRuntimeGrants: Record<string, RuntimePrivilege[]> = {};

/**
 * App tables that are no entity but hold a tenant's rows, put under RLS beside the Yjs tables: each declares the tenant
 * policy in its schema, which the verify block asserts.
 */
export const appRlsTables: string[] = [];

/** App tables with a `tenant_id` column left outside RLS on purpose, each with its reason: the verify block refuses any other. */
export const appTenantTablesOutsideRls: Record<string, string> = {};

/**
 * App tables without a `tenant_id` that have an `organization_id` or a foreign key to a table with one, each with its
 * reason: the verify block refuses any other. A table that holds a tenant's rows takes a `tenant_id` and goes in
 * `appRlsTables`.
 */
export const appTablesWithoutTenant: Record<string, string> = {};

/** Regenerable app tables, merged after cella's in the UNLOGGED migration: a crash of Postgres empties them. */
export const appUnloggedTables: string[] = [];

/** App rows the nightly retention run deletes, after cella's `sweepRules`; each period comes from `appConfig.retention`. */
export const appSweepRules: SweepRule[] = [];
