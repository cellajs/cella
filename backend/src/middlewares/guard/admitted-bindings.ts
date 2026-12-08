import type { Context } from 'hono';
import type { Actor, DbContext, Env } from '#/core/context';
import { refusingConnection } from '#/middlewares/guard/sign-in-policy';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { statusRefusal } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';

type UserActor = Extract<Actor, { kind: 'user' }>;
type ServiceActor = Extract<Actor, { kind: 'service' }>;

/** How a person signed in, which their tenants' sign-in policies judge, and whether they act as system admin. */
export interface UserAdmission {
  person: Pick<UserActor, 'id' | 'authStrategy' | 'connectionId'>;
  isSystemAdmin: boolean;
}

/**
 * Why the tenant admits no binding of the actor now, or null while it admits them: it serves no one by its status or
 * end (`statusRefusal`), or its sign-in policy refuses the person's sign-in (`refusingConnection`), which exempts a
 * system admin.
 * @param signIn - Left out for a service account and before a session exists: no sign-in policy judges those.
 * @returns The refusal, with the connection to sign in through when the sign-in policy is what refuses.
 */
export const admissionRefusal = async (
  ctx: DbContext,
  tenant: TenantModel | undefined,
  signIn?: UserAdmission,
): Promise<{ connectionId?: string } | null> => {
  if (statusRefusal(tenant) || !tenant) return {};
  const connection = signIn && !signIn.isSystemAdmin ? await refusingConnection(ctx, signIn.person, tenant) : undefined;
  return connection ? { connectionId: connection.id } : null;
};

/** The bindings whose tenant admits the actor now ({@link admissionRefusal}), asked once per tenant. */
const admitByTenant = async <B>(ctx: DbContext, bindings: B[], tenantIdOf: (binding: B) => string, signIn?: UserAdmission): Promise<B[]> => {
  const tenantIds = [...new Set(bindings.map(tenantIdOf))];
  const refusals = new Map(await Promise.all(tenantIds.map(async (id) => [id, await admissionRefusal(ctx, await loadTenant(id), signIn)] as const)));
  return bindings.filter((binding) => !refusals.get(tenantIdOf(binding)));
};

/**
 * A person's memberships in the tenants that admit this sign-in now ({@link admissionRefusal}). The guards admit a
 * request with it, and the stream checks its registration against it again.
 */
export const admitUserMemberships = <B extends { tenantId: string }>(ctx: DbContext, signIn: UserAdmission, held: B[]): Promise<B[]> =>
  admitByTenant(ctx, held, ({ tenantId }) => tenantId, signIn);

/** The memberships a session holds: an embedded (`lti`) session only those in its connection's tenant, whatever else the account belongs to. */
export const sessionMemberships = <B extends { tenantId: string }>(
  held: B[],
  { authStrategy, connectionTenantId }: { authStrategy: string; connectionTenantId: string | null },
): B[] => (authStrategy === 'lti' ? held.filter(({ tenantId }) => tenantId === connectionTenantId) : held);

/**
 * Sets a person's actor with the memberships `admitUserMemberships` admits: `memberships` and `actor.bindings` hold the
 * same rows, and the request knows nothing of a tenant that refuses it. Runs after the guard set `db` and `isSystemAdmin`.
 */
export const setAdmittedUserActor = async (ctx: Context<Env>, actor: UserActor, held: Env['Variables']['memberships']): Promise<void> => {
  const admitted = await admitUserMemberships(ctx, { person: actor, isSystemAdmin: ctx.var.isSystemAdmin }, held);
  ctx.set('memberships', admitted);
  ctx.set('actor', { ...actor, bindings: admitted });
};

/** Sets a service account's actor with its stored bindings, all in its own tenant: none while that tenant serves no one. */
export const setAdmittedServiceActor = async (ctx: Context<Env>, actor: ServiceActor): Promise<void> => {
  ctx.set('actor', { ...actor, bindings: await admitByTenant(ctx, actor.bindings, () => actor.tenantId) });
};
