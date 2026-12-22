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

/**
 * `runtime_role` privileges on app tables, merged over template defaults; release verify rejects undeclared privileges.
 * An RLS app table gets full CRUD unless an entry here narrows it.
 */
export const appRuntimePrivileges: Record<string, RuntimePrivilege[]> = {};

/** App tables with `tenant_id` outside RLS, mapped to their reason; any other table with `tenant_id` needs its tenant policy. */
export const appTenantTablesOutsideRls: Record<string, string> = {};

/** App tables with `tenant_id` and `organization_id` and no key to that organization, mapped to their reason; the release check rejects any other. */
export const appTablesWithoutOrganizationKey: Record<string, string> = {};

/** Regenerable app tables, which the migrate step sets UNLOGGED beside the template's: a crash of Postgres empties them. */
export const appUnloggedTables: string[] = [];

/** App rows the nightly retention run deletes, after cella's `sweepRules`; each period comes from `appConfig.retention`. */
export const appSweepRules: SweepRule[] = [];
