import type { Context } from 'hono';
import type { Actor, Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { admissionRefusal } from '#/middlewares/guard/admitted-bindings';
import { routeTarget } from '#/middlewares/guard/route-target';
import { stepUpRequired } from '#/modules/auth/core';
import { holdsMembershipInTenant } from '#/modules/memberships/memberships-queries';
import { countOrganizationsByTenant } from '#/modules/organization/organization-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusalError } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';

/**
 * A foothold in the tenant without a binding there: a system admin's, or the tenant creator's while the tenant has no
 * organization (bootstrap). Creating it makes them its admin, and leaving it ends their part in the tenant.
 */
const holdsUnboundFoothold = async (ctx: Context<Env>, actor: Actor, tenant: TenantModel): Promise<boolean> => {
  if (actor.kind === 'service') return false;
  if (ctx.var.isSystemAdmin) return true;
  // An embedded session's one tenant is its connection's, which has its organization.
  if (tenant.createdBy !== actor.id || actor.authStrategy === 'lti') return false;
  return (await countOrganizationsByTenant(ctx, { tenantId: tenant.id })) === 0;
};

/**
 * A membership in the tenant that this sign-in is not admitted with, read on the refusal path alone. An embedded
 * session's one tenant is its connection's: it learns of no other.
 */
const holdsRefusedMembership = async (ctx: Context<Env>, actor: Actor, tenant: TenantModel): Promise<boolean> =>
  actor.kind === 'user' && actor.authStrategy !== 'lti' && (await holdsMembershipInTenant(ctx, { userId: actor.id, tenantId: tenant.id }));

/**
 * Resolves the URL's tenant and checks the actor may act in it: a binding there that the tenant admits now, which the
 * guard that set the actor decided (`setAdmittedUserActor`), or an unbound foothold ({@link holdsUnboundFoothold}) the
 * tenant admits (`admissionRefusal`). A missing tenant, one the actor holds no foothold in and one that serves no one
 * get one identical 403, which says only "not yours": a tenant id is no secret. Only the sign-in policy names its way
 * in, to a person who holds a foothold or a membership there. A system admin whose role `userGuard` withheld is asked
 * to step up. Sets the tenant context; orgGuard resolves organizations.
 */
export const tenantGuard = xMiddleware(
  {
    functionName: 'tenantGuard',
    type: 'x-guard',
    errors: [403],
    requires: ['actor'],
    provides: ['tenant'],
    name: 'Tenant',
    description:
      "Requires membership in this tenant. System admins also pass, on a write with a second factor proven in the last 10 minutes, and so does the tenant's creator until it has an organization.",
  },
  async (ctx, next) => {
    const { tenantId } = routeTarget(ctx);

    const actor = ctx.var.actor;

    // A service actor's tenant comes from its key, never from the URL: the two must agree, checked before any lookup
    // so a key learns nothing about other tenants.
    const serviceOfOtherTenant = actor.kind === 'service' && actor.tenantId !== tenantId;
    if (serviceOfOtherTenant) throw tenantRefusalError();

    const notYours = () => (ctx.var.withheldSystemRole ? stepUpRequired(ctx.var.withheldSystemRole) : tenantRefusalError());
    const tenant = await loadTenant(tenantId);
    if (!tenant) throw notYours();

    const bound = actor.bindings.length > 0 && (actor.kind === 'service' || actor.bindings.some((binding) => binding.tenantId === tenantId));
    if (!bound) {
      const signIn = actor.kind === 'user' ? { person: actor, isSystemAdmin: ctx.var.isSystemAdmin } : undefined;
      const refusal = await admissionRefusal(ctx, tenant, signIn);
      const unbound = await holdsUnboundFoothold(ctx, actor, tenant);
      if (refusal?.connectionId && (unbound || (await holdsRefusedMembership(ctx, actor, tenant)))) throw tenantRefusalError(refusal);
      if (refusal || !unbound) throw notYours();
    }

    ctx.set('tenantId', tenantId);
    ctx.set('tenant', tenant);
    await next();
  },
);
