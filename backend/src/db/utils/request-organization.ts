import { and, eq, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { EntityType } from 'shared';
import type { TenantOrgIdsContext } from '#/core/context';
import { AppError } from '#/core/error';

/**
 * The tenant and organization ids the guard chain set for this request. A query inside an organization that runs
 * without both `tenantGuard` and `orgGuard` means a route was defined without its guards: a server error, not a
 * request error.
 */
export const requestOrganization = (ctx: TenantOrgIdsContext, entityType?: EntityType): { tenantId: string; organizationId: string } => {
  const { tenantId, organizationId } = ctx.var;
  if (!tenantId || !organizationId) {
    throw new AppError(500, 'server_error', 'error', { entityType, meta: { reason: 'Organization query without tenant and organization guards' } });
  }
  return { tenantId, organizationId };
};

/**
 * `tenant_id = ? AND organization_id = ?` from guarded context, for a write or a lookup of rows already decided by id
 * (updates, soft-deletes, bulk writes). It holds no read grant: a list, a count or a search reads through
 * `listedProductsWhere`. Redundant with RLS and global UUID identity on purpose: removing RLS must broaden no application query.
 */
export const requestOrganizationWhere = (
  ctx: TenantOrgIdsContext,
  table: { tenantId: PgColumn; organizationId: PgColumn },
  entityType?: EntityType,
): SQL => {
  const { tenantId, organizationId } = requestOrganization(ctx, entityType);
  return and(eq(table.tenantId, tenantId), eq(table.organizationId, organizationId)) as SQL;
};
