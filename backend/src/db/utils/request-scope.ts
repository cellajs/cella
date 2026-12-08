import { and, eq, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { EntityType } from 'shared';
import type { ScopeContext } from '#/core/context';
import { AppError } from '#/core/error';

/**
 * The tenant and organization ids the guard chain set for this request. Scoped code reached without both
 * `tenantGuard` and `orgGuard` means a route was defined without its guards: a server error, not a request error.
 */
export const requestScope = (ctx: ScopeContext, entityType?: EntityType): { tenantId: string; organizationId: string } => {
  const { tenantId, organizationId } = ctx.var;
  if (!tenantId || !organizationId) {
    throw new AppError(500, 'server_error', 'error', { entityType, meta: { reason: 'Scoped query without tenant and organization guards' } });
  }
  return { tenantId, organizationId };
};

/**
 * `tenant_id = ? AND organization_id = ?` from guarded context, for a write or a lookup of rows already decided by id
 * (updates, soft-deletes, bulk predicates). It holds no read scope: a list, a count or a search reads through
 * `readableRowsWhere`. Redundant with RLS and global UUID identity on purpose: removing RLS must broaden no application query.
 */
export const requestScopeWhere = (ctx: ScopeContext, table: { tenantId: PgColumn; organizationId: PgColumn }, entityType?: EntityType): SQL => {
  const { tenantId, organizationId } = requestScope(ctx, entityType);
  return and(eq(table.tenantId, tenantId), eq(table.organizationId, organizationId)) as SQL;
};
