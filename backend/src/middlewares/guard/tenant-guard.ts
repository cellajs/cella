// review:unreviewed

import type { Actor, DbContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { admissionRefusal } from '#/middlewares/guard/admitted-bindings';
import { routeTarget } from '#/middlewares/guard/route-target';
import { holdsMembershipInTenant } from '#/modules/memberships/memberships-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusalError } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';

/** A membership this sign-in is not admitted with; an embedded session learns of no tenant but its connection's. */
const holdsRefusedMembership = async (ctx: DbContext, actor: Actor, tenant: TenantModel): Promise<boolean> =>
  actor.kind === 'user' && actor.authMethod !== 'lti' && (await holdsMembershipInTenant(ctx, { userId: actor.id, tenantId: tenant.id }));

/**
 * Resolves the URL's tenant for an actor with an admitted binding, or rejects with 403.
 * Missing tenants return the same 403; sign-in method hints are returned only to actors with a membership.
 */
export const tenantGuard = xMiddleware(
  {
    functionName: 'tenantGuard',
    type: 'x-guard',
    errors: [403],
    requires: ['actor'],
    provides: ['tenant'],
    name: 'Tenant',
    description: 'Requires membership in this tenant.',
  },
  async (ctx, next) => {
    const { tenantId } = routeTarget(ctx);

    const actor = ctx.var.actor;

    // Checked before any lookup: an API key learns nothing about other tenants.
    const serviceOfOtherTenant = actor.kind === 'service_account' && actor.tenantId !== tenantId;
    if (serviceOfOtherTenant) throw tenantRefusalError();

    const tenant = await loadTenant(tenantId);
    if (!tenant) throw tenantRefusalError();

    const bound = actor.bindings.length > 0 && (actor.kind === 'service_account' || actor.bindings.some((binding) => binding.tenantId === tenantId));
    if (!bound) {
      const refusal = await admissionRefusal(ctx, tenant, actor.kind === 'user' ? actor : undefined);
      if (refusal?.connectionId && (await holdsRefusedMembership(ctx, actor, tenant))) throw tenantRefusalError(refusal);
      throw tenantRefusalError();
    }

    ctx.set('tenantId', tenantId);
    ctx.set('tenant', tenant);
    await next();
  },
);
