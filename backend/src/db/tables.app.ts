// review:unreviewed

import type { RuntimePrivilege, SweepRule } from '#/tables';

/**
 * `runtime_role` privileges on app tables, merged over template defaults; release verify rejects undeclared privileges.
 * An RLS app table gets full CRUD unless an entry here narrows it.
 */
export const appRuntimePrivileges: Record<string, RuntimePrivilege[]> = {};

/** App tables with `organization_id` outside RLS, mapped to their reason; any other table with `organization_id` needs its tenant policy. */
export const appTenantTablesOutsideRls: Record<string, string> = {};

/** App tables with `organization_id` and no key to that organization, mapped to their reason; the release check rejects any other. */
export const appTablesWithoutOrganizationKey: Record<string, string> = {};

/** Regenerable app tables, which the migrate step sets UNLOGGED beside the template's: a crash of Postgres empties them. */
export const appUnloggedTables: string[] = [];

/** App rows the nightly retention run deletes, after cella's `sweepRules`; each period comes from `appConfig.retention`. */
export const appSweepRules: SweepRule[] = [];

/**
 * SQL statements the nightly retention run executes first, for work that reads rows before they age out, such as a
 * roll-up of daily counts. Each runs in its own transaction, as a write of the job. One that fails ends the run:
 * nothing ages out that night.
 */
export const appRetentionSteps: string[] = [];
