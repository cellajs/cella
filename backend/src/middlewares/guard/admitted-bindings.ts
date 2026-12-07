import type { Context } from 'hono';
import type { Actor, DbContext, Env, RefusedTenant } from '#/core/context';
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

/** How a person signed in, which their tenants' sign-in policies judge, and whether they act as system admin. */
interface UserAdmission {
  person: Pick<UserActor, 'id' | 'authStrategy' | 'connectionId'>;
  isSystemAdmin: boolean;
}

/**
 * Splits a person's memberships by whether their tenant serves this sign-in now: a tenant refuses by its status or end
 * (`tenantRefusal`), then by its sign-in policy (`refusingConnection`), which exempts a system admin as `tenantGuard`
 * does. The guards admit a request with it, and the stream checks its registration against it again.
 */
export const admitUserMemberships = <B extends { tenantId: string; organizationId: string }>(
  ctx: DbContext,
  { person, isSystemAdmin }: UserAdmission,
  held: B[],
) =>
  admitByTenant(
    held,
    ({ tenantId }) => tenantId,
    async (tenant) => {
      const status = statusRefusal(tenant);
      if (status || !tenant || isSystemAdmin) return status;
      const connection = await refusingConnection(ctx, person, tenant);
      return connection ? { reason: 'sso_required', connectionId: connection.id } : null;
    },
  );

/** The memberships a session holds: an embedded (`lti`) session only those in its connection's tenant, whatever else the account belongs to. */
export const sessionMemberships = <B extends { tenantId: string }>(
  held: B[],
  { authStrategy, connectionTenantId }: { authStrategy: string; connectionTenantId: string | null },
): B[] => (authStrategy === 'lti' ? held.filter(({ tenantId }) => tenantId === connectionTenantId) : held);

/**
 * Sets a person's actor with the memberships `admitUserMemberships` admits: `memberships` and `actor.bindings` hold the
 * same rows, and `refusedTenants` names each other tenant with why. Runs after the guard set `db` and `isSystemAdmin`.
 */
export const setAdmittedUserActor = async (ctx: Context<Env>, actor: UserActor, held: Env['Variables']['memberships']): Promise<void> => {
  const { admitted, refused } = await admitUserMemberships(ctx, { person: actor, isSystemAdmin: ctx.var.isSystemAdmin }, held);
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
