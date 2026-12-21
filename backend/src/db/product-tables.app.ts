// review:unreviewed

import type { ProductEntityType } from 'shared';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import type { ResolvableTable, RuntimePrivilege, SweepRule } from '#/tables';

/**
 * Product tables by type as lazy getters (pinned; apps list theirs), resolved into `entityTables` by `tables.ts`.
 * Kept separate from `channel-tables.app.ts` to avoid load-order cycles under drizzle-kit's per-file loading; `satisfies` catches missing types.
 */
export const productTables = { attachment: () => attachmentsTable, bundle: () => bundlesTable } satisfies Record<
  ProductEntityType,
  () => ResolvableTable
>;

/** Extra `runtime_role` privileges on non-RLS app tables, merged over template defaults; release verify rejects undeclared privileges. */
export const appRuntimePrivileges: Record<string, RuntimePrivilege[]> = {};

/**
 * App tables that are no entity but hold a tenant's rows, put under RLS beside the Yjs tables: each declares the tenant
 * policy in its schema, which the release verify checks.
 */
export const appRlsTables: string[] = [];

/** App tables with `tenant_id` intentionally outside RLS, mapped to their reason; release verify rejects unlisted tables. */
export const appTenantTablesOutsideRls: Record<string, string> = {};

/** Regenerable app tables, which the migrate step sets UNLOGGED beside the template's: a crash of Postgres empties them. */
export const appUnloggedTables: string[] = [];

/** App rows the nightly retention run deletes, after cella's `sweepRules`; each period comes from `appConfig.retention`. */
export const appSweepRules: SweepRule[] = [];
