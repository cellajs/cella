// review:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';

/**
 * The route's organization id, lowercased to match the stored id; a system admin route names it `tenantId`.
 * @throws AppError 400 `invalid_request` for a URL without an organization id.
 */
export const routeTarget = (ctx: RequestContext): { organizationId: string } => {
  const organizationId = (ctx.req.param('organizationId') ?? ctx.req.param('tenantId'))?.toLowerCase();
  if (!organizationId) throw new AppError(400, 'invalid_request', 'error', { meta: { reason: 'Missing organizationId parameter' } });
  return { organizationId };
};
