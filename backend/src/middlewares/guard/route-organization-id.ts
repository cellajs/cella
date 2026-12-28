// review:unreviewed

import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';

/**
 * The route's organization id, lowercased to match the stored id; a system admin route takes it as `tenantId`.
 * @throws AppError 400 `invalid_request` for a URL without an organization id.
 */
export const routeOrganizationId = (ctx: RequestContext): string => {
  const organizationId = (ctx.req.param('organizationId') ?? ctx.req.param('tenantId'))?.toLowerCase();
  if (!organizationId) throw new AppError(400, 'invalid_request', 'error', { meta: { reason: 'Missing organizationId parameter' } });
  return organizationId;
};
