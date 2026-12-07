import type { Context } from 'hono';
import type { Actor, Env, RefusedTenant } from '#/core/context';
import { refusingConnection } from '#/middlewares/guard/sign-in-policy';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { type TenantRefusal, tenantRefusal } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';

type UserActor = Extract<Actor, { kind: 'user' }>;
type ServiceActor = Extract<Actor, { kind: 'service' }>;

/** A tenant row gone from under its bindings serves no one. */
const statusRefusal = (tenant: TenantModel | undefined): TenantRefusal | null => {
  const reason = tenant ? tenantRefusal(tenant) : 'deleted';
  return reason && { reason };
};

/** Splits bindings by whether their tenant serves the actor now, asking `refusalOf` once per tenant. */
const admitByTenant = async <B extends { organizationId: string }>(
  bindings: B[],
  tenantIdOf: (binding: B) => string,
  refusalOf: (tenant: TenantModel | undefined) => Promise<TenantRefusal | null>,
) => {
  const tenantIds = [...new Set(bindings.map(tenantIdOf))];
  const refusals = new Map(await Promise.all(tenantIds.map(async (id) => [id, await refusalOf(await loadTenant(id))] as const)));
  const refused = new Map<string, RefusedTenant>();
  const admitted = bindings.filter((binding) => {
    const tenantId = tenantIdOf(binding);
    const refusal = refusals.get(tenantId);
    if (refusal) refused.set(tenantId, { ...refusal, organizationId: binding.organizationId });
    return !refusal;
  });
  return { admitted, refused };
};

/**
 * Sets a person's actor with the memberships whose tenant serves this sign-in now: `memberships` and `actor.bindings`
 * hold the same rows, and `refusedTenants` names each other tenant with why. A tenant refuses by its status or end
 * (`tenantRefusal`), then by its sign-in policy (`refusingConnection`), which exempts a system admin as `tenantGuard`
 * does. Runs after the guard set `db` and `isSystemAdmin`.
 */
export const setAdmittedUserActor = async (ctx: Context<Env>, actor: UserActor, held: Env['Variables']['memberships']): Promise<void> => {
  const { admitted, refused } = await admitByTenant(
    held,
    ({ tenantId }) => tenantId,
    async (tenant) => {
      const status = statusRefusal(tenant);
      if (status || !tenant || ctx.var.isSystemAdmin) return status;
      const connection = await refusingConnection(ctx, actor, tenant);
      return connection ? { reason: 'sso_required', connectionId: connection.id } : null;
    },
  );
  ctx.set('memberships', admitted);
  ctx.set('actor', { ...actor, bindings: admitted });
  ctx.set('refusedTenants', refused);
};

/** Sets a service account's actor with its stored bindings, all in its own tenant: none while that tenant serves no one. */
export const setAdmittedServiceActor = async (ctx: Context<Env>, actor: ServiceActor): Promise<void> => {
  const { admitted, refused } = await admitByTenant(
    actor.bindings,
    () => actor.tenantId,
    async (tenant) => statusRefusal(tenant),
  );
  ctx.set('actor', { ...actor, bindings: admitted });
  ctx.set('refusedTenants', refused);
};
