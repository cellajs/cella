// review:unreviewed

import { and, eq, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { EntityType } from 'shared';
import type { TenantOrgIdsContext } from '#/core/context';
import { AppError } from '#/core/error';

/**
 * The tenant and organization ids `tenantGuard` and `orgGuard` set for this request.
 * @throws AppError 500 `server_error` when either is missing: the route was defined without those guards.
 */
export const requestOrganization = (ctx: TenantOrgIdsContext, entityType?: EntityType): { tenantId: string; organizationId: string } => {
  const { tenantId, organizationId } = ctx.var;
  if (!tenantId || !organizationId) {
    throw new AppError(500, 'server_error', 'error', { entityType, meta: { reason: 'Organization query without tenant and organization guards' } });
  }
  return { tenantId, organizationId };
};

/**
 * Limits a write or a lookup by id to the request's organization; it holds no read grant.
 * A list, a count or a search reads through `listedProductsWhere`.
 * Redundant with RLS on purpose: removing RLS must broaden no application query.
 */
export const requestOrganizationWhere = (
  ctx: TenantOrgIdsContext,
  table: { tenantId: PgColumn; organizationId: PgColumn },
  entityType?: EntityType,
): SQL => {
  const { tenantId, organizationId } = requestOrganization(ctx, entityType);
  return and(eq(table.tenantId, tenantId), eq(table.organizationId, organizationId)) ?? sql`false`;
};
