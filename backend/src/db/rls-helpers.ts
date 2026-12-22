// review:unreviewed

import { sql } from 'drizzle-orm';
import { pgPolicy } from 'drizzle-orm/pg-core';

/** `app.tenant_id` as a scalar subquery, which Postgres reads once per statement (an InitPlan), not once per row. */
const tenantSetting = sql.raw(`(SELECT current_setting('app.tenant_id', true))`);

/** The row's `tenant_id` equals `app.tenant_id`, which is set and not empty (fail-closed). */
const tenantMatch = (t: { tenantId: unknown }) => sql`
  COALESCE(${tenantSetting}, '') != ''
  AND ${t.tenantId} = ${tenantSetting}
`;

/** The name of the one policy an RLS table carries. */
export const tenantPolicyName = (tableName: string) => `${tableName}_tenant_policy`;

/**
 * A statement by `runtime_role` reads and writes rows of the transaction's tenant only, and none when no tenant is set.
 * Soft-deleted rows match too: a query on a product table filters them itself.
 */
export const tenantPolicy = (tableName: string, table: { tenantId: unknown }) =>
  pgPolicy(tenantPolicyName(tableName), { for: 'all', using: tenantMatch(table) });
