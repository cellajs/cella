// review:unreviewed

import { sql } from 'drizzle-orm';
import { pgPolicy } from 'drizzle-orm/pg-core';

/**
 * `app.tenant_id` as a scalar subquery, which Postgres reads once per statement (an InitPlan), not once per row.
 * A setting that is unset or '' (its value after a tenant transaction ends) reads as null, which equals no row's tenant.
 */
const tenantSetting = sql.raw(`(SELECT NULLIF(current_setting('app.tenant_id', true), ''))`);

/** The name of the one policy an RLS table carries. */
export const tenantPolicyName = (tableName: string) => `${tableName}_tenant_policy`;

/**
 * A statement by `runtime_role` reads and writes rows of the transaction's tenant only, and none when no tenant is set.
 * The release verify compares each policy with this one comparison. Soft-deleted rows match too: a product query filters them.
 */
export const tenantPolicy = (tableName: string, table: { tenantId: unknown }) =>
  pgPolicy(tenantPolicyName(tableName), { for: 'all', using: sql`${table.tenantId} = ${tenantSetting}` });
