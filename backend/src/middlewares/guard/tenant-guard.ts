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

/** An unbound foothold: a system admin's, or the creator's until the first organization makes them its admin. */
const holdsUnboundFoothold = async (ctx: Context<Env>, actor: Actor, tenant: TenantModel): Promise<boolean> => {
  if (actor.kind === 'service_account') return false;
  if (ctx.var.isSystemAdmin) return true;
  // An embedded session acts only in its connection's tenant, which has an organization.
  if (tenant.createdBy !== actor.id || actor.authMethod === 'lti') return false;
  return (await countOrganizationsByTenant(ctx, { tenantId: tenant.id })) === 0;
};

/** A membership this sign-in is not admitted with; an embedded session learns of no tenant but its connection's. */
const holdsRefusedMembership = async (ctx: Context<Env>, actor: Actor, tenant: TenantModel): Promise<boolean> =>
  actor.kind === 'user' && actor.authMethod !== 'lti' && (await holdsMembershipInTenant(ctx, { userId: actor.id, tenantId: tenant.id }));

/**
 * Sets the URL's tenant for an actor with an admitted binding or an unbound foothold there, else refuses with 403.
 * A missing tenant gets the same 403; a sign-in policy names its way in only to someone with a foothold or membership.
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

    // Checked before any lookup: a key learns nothing about other tenants.
    const serviceOfOtherTenant = actor.kind === 'service_account' && actor.tenantId !== tenantId;
    if (serviceOfOtherTenant) throw tenantRefusalError();

    const notYours = () => (ctx.var.withheldSystemRole ? stepUpRequired(ctx.var.withheldSystemRole) : tenantRefusalError());
    const tenant = await loadTenant(tenantId);
    if (!tenant) throw notYours();

    const bound = actor.bindings.length > 0 && (actor.kind === 'service_account' || actor.bindings.some((binding) => binding.tenantId === tenantId));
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
