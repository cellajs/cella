// review:unreviewed

import type { Actor, DbContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { admissionRejection } from '#/middlewares/guard/admitted-bindings';
import { routeOrganizationId } from '#/middlewares/guard/route-organization-id';
import { holdsMembershipInTenant } from '#/modules/memberships/memberships-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRejectionError } from '#/modules/tenants/tenant-serving';

/** A membership this sign-in is not admitted with; an embedded session learns of no tenant but its connection's. */
const holdsRejectedMembership = async (ctx: DbContext, actor: Actor, organizationId: string): Promise<boolean> =>
  actor.kind === 'user' && actor.authMethod !== 'lti' && (await holdsMembershipInTenant(ctx, { userId: actor.id, organizationId }));

/**
 * Resolves the URL's tenant for an actor with an admitted binding in its organization, or rejects with 403.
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
    description: 'Requires membership in this organization or in a channel inside it.',
  },
  async (ctx, next) => {
    const organizationId = routeOrganizationId(ctx);

    const actor = ctx.var.actor;

    // Checked before any lookup: an API key learns nothing about other organizations.
    const serviceOfOtherOrganization = actor.kind === 'service_account' && actor.organizationId !== organizationId;
    if (serviceOfOtherOrganization) throw tenantRejectionError();

    // An id that is no UUID loads no tenant: the same 403.
    const tenant = await loadTenant(organizationId);
    if (!tenant) throw tenantRejectionError();

    // A binding below the organization carries its `organizationId`; beyond this foothold, the permission engine decides.
    const bound = actor.bindings.some((binding) => binding.organizationId === organizationId);
    if (!bound) {
      const rejection = await admissionRejection(ctx, tenant, actor.kind === 'user' ? actor : undefined);
      if (rejection?.connectionId && (await holdsRejectedMembership(ctx, actor, organizationId))) throw tenantRejectionError(rejection);
      throw tenantRejectionError();
    }

    ctx.set('organizationId', organizationId);
    ctx.set('tenant', tenant);
    await next();
  },
);
