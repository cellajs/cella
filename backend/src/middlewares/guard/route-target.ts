// review:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';

/** 400 error returned when a guard's required route parameter is missing. */
export const missingRouteParam = (name: 'tenantId' | 'organizationId') =>
  new AppError(400, 'invalid_request', 'error', { meta: { reason: `Missing ${name} parameter` } });

/**
 * The route's tenant and organization ids; the tenant id is lowercased to match the spelling `tenantGuard` resolves.
 * @throws AppError 400 `invalid_request` for a URL without a tenant id.
 */
export const routeTarget = (ctx: RequestContext): { tenantId: string; organizationId?: string } => {
  const tenantId = ctx.req.param('tenantId')?.toLowerCase();
  if (!tenantId) throw missingRouteParam('tenantId');
  return { tenantId, organizationId: ctx.req.param('organizationId') };
};
