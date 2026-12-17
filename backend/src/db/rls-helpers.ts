// review:unreviewed

import { sql } from 'drizzle-orm';
import { pgPolicy } from 'drizzle-orm/pg-core';

/** A session variable as a scalar subquery, which Postgres reads once per statement (an InitPlan), not once per row. */
const setting = (name: 'app.tenant_id' | 'app.include_deleted') => sql.raw(`(SELECT current_setting('${name}', true))`);

/** Fail-closed check: `app.tenant_id` is set and not empty. */
const tenantContextSet = sql`COALESCE(${setting('app.tenant_id')}, '') != ''`;

/** The row's `tenant_id` equals `app.tenant_id` (fail-closed). */
const tenantMatch = (t: { tenantId: unknown }) => sql`
  ${tenantContextSet}
  AND ${t.tenantId} = ${setting('app.tenant_id')}
`;

/** A row of the transaction's tenant, a soft-deleted one only with `app.include_deleted`. */
const tenantRowCondition = (t: { tenantId: unknown; deletedAt?: unknown }) => {
  const includeDeleted = sql`${setting('app.include_deleted')} = 'true'`;
  const existingRow = t.deletedAt ? sql`AND (${t.deletedAt} IS NULL OR ${includeDeleted})` : sql``;

  return sql`
    ${tenantMatch(t)}
    ${existingRow}
  `;
};

/** The name of the one policy an RLS table carries. */
export const tenantPolicyName = (tableName: string) => `${tableName}_tenant_policy`;

/**
 * A statement by `runtime_role` reads and writes rows of the transaction's tenant only, and none when no tenant is set.
 * A written row is checked against the same condition: a soft delete runs with `app.include_deleted`.
 */
export const tenantPolicy = (tableName: string, table: { tenantId: unknown; deletedAt?: unknown }) =>
  pgPolicy(tenantPolicyName(tableName), { for: 'all', using: tenantRowCondition(table) });
