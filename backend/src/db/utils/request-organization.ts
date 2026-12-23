// review:unreviewed

import { eq, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { EntityType } from 'shared';
import type { TenantOrgIdsContext } from '#/core/context';
import { AppError } from '#/core/error';

/**
 * The organization id `tenantGuard` and `orgGuard` set for this request.
 * @throws AppError 500 `server_error` when it is missing: the route was defined without those guards.
 */
export const requestOrganization = (ctx: TenantOrgIdsContext, entityType?: EntityType): { organizationId: string } => {
  const { organizationId } = ctx.var;
  if (!organizationId) {
    throw new AppError(500, 'server_error', 'error', { entityType, meta: { reason: 'Organization query without tenant and organization guards' } });
  }
  return { organizationId };
};

/**
 * Limits a write or a lookup by id to the request's organization; it holds no read grant.
 * A list, a count or a search reads through `listedProductsWhere`.
 * Redundant with RLS on purpose: removing RLS must broaden no application query.
 */
export const requestOrganizationWhere = (ctx: TenantOrgIdsContext, table: { organizationId: PgColumn }, entityType?: EntityType): SQL =>
  eq(table.organizationId, requestOrganization(ctx, entityType).organizationId);
