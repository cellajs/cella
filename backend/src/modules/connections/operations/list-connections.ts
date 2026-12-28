// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { findConnectionsByTenant } from '#/modules/connections/connections-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';

/**
 * The tenant's SSO connections, their writers resolved to actor refs.
 * @throws AppError 404 `not_found` for a tenant that does not exist.
 */
export const listConnectionsOp = async (ctx: DbContext, organizationId: string) => {
  if (!(await loadTenant(organizationId))) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'tenant' } });
  return withActorRefs(ctx, await findConnectionsByTenant(ctx, { organizationId, kind: 'sso' }));
};
