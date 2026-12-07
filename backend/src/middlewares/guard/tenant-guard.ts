import type { Context } from 'hono';
import type { Actor, Env } from '#/core/context';
import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import { routeTarget } from '#/middlewares/guard/route-target';
import { refusingConnection } from '#/middlewares/guard/sign-in-policy';
import { stepUpRequired } from '#/modules/auth/core';
import { countOrganizationsByTenant } from '#/modules/organization/organization-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { type TenantRefusal, tenantRefusal, tenantRefusalError } from '#/modules/tenants/tenant-serving';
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
 * Why the tenant refuses an unbound foothold now: its status or end, and for the creator its sign-in policy (a system
 * admin is exempt).
 */
const unboundRefusal = async (ctx: Context<Env>, actor: Actor, tenant: TenantModel): Promise<TenantRefusal | null> => {
  const status = tenantRefusal(tenant);
  if (status) return { reason: status };
  const connection = actor.kind === 'user' && !ctx.var.isSystemAdmin ? await refusingConnection(ctx, actor, tenant) : undefined;
  return connection ? { reason: 'sso_required', connectionId: connection.id } : null;
};

/**
 * Resolves the URL's tenant and checks the actor may act in it: a binding there that the tenant admits now, which the
 * guard that set the actor decided (`setAdmittedUserActor`), or an unbound foothold ({@link holdsUnboundFoothold}). A
 * missing tenant, one the actor holds no foothold in and an inactive one without a foothold get one identical 403,
 * which says only "not yours": a tenant id is no secret. Why a tenant refuses shows only past that check
 * (`refusedTenants`). A system admin whose role `userGuard` withheld is asked to step up there. Sets the tenant
 * context; orgGuard resolves organizations.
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
    if (serviceOfOtherTenant) throw new AppError(403, 'forbidden', 'warn', { meta: { resource: 'tenant' } });

    const tenant = await loadTenant(tenantId);
    const bound = actor.bindings.length > 0 && (actor.kind === 'service' || actor.bindings.some((binding) => binding.tenantId === tenantId));
    const refused = ctx.var.refusedTenants.get(tenantId);
    if (!tenant || !(bound || refused || (await holdsUnboundFoothold(ctx, actor, tenant)))) {
      if (ctx.var.withheldSystemRole) throw stepUpRequired(ctx.var.withheldSystemRole);
      throw new AppError(403, 'forbidden', 'warn', { meta: { resource: 'tenant' } });
    }
    const refusal = refused ?? (bound ? null : await unboundRefusal(ctx, actor, tenant));
    if (refusal) throw tenantRefusalError(refusal);

    ctx.set('tenantId', tenantId);
    ctx.set('tenant', tenant);
    await next();
  },
);
