import type { Context } from 'hono';
import type { Actor, DbContext, Env } from '#/core/context';
import { refusingConnection } from '#/middlewares/guard/sign-in-policy';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { statusRefusal } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';

type UserActor = Extract<Actor, { kind: 'user' }>;
type ServiceActor = Extract<Actor, { kind: 'service' }>;

/** How a person signed in, which their tenants' sign-in policies judge. */
export type SignedInPerson = Pick<UserActor, 'id' | 'authStrategy' | 'connectionId'>;

/**
 * Why the tenant admits none of the actor's bindings now.
 * @param signIn - Left out for a service account and before a session exists: no sign-in policy judges those.
 * @returns The refusal, with the connection to sign in through when the sign-in policy refuses; null when admitted.
 */
export const admissionRefusal = async (
  ctx: DbContext,
  tenant: TenantModel | undefined,
  signIn?: SignedInPerson,
): Promise<{ connectionId?: string } | null> => {
  if (statusRefusal(tenant) || !tenant) return {};
  const connection = signIn ? await refusingConnection(ctx, signIn, tenant) : undefined;
  return connection ? { connectionId: connection.id } : null;
};

const admitByTenant = async <B>(ctx: DbContext, bindings: B[], tenantIdOf: (binding: B) => string, signIn?: SignedInPerson): Promise<B[]> => {
  const tenantIds = [...new Set(bindings.map(tenantIdOf))];
  const refusals = new Map(await Promise.all(tenantIds.map(async (id) => [id, await admissionRefusal(ctx, await loadTenant(id), signIn)] as const)));
  return bindings.filter((binding) => !refusals.get(tenantIdOf(binding)));
};

/** A person's memberships in the tenants that admit this sign-in now. */
export const admitUserMemberships = <B extends { tenantId: string }>(ctx: DbContext, signIn: SignedInPerson, held: B[]): Promise<B[]> =>
  admitByTenant(ctx, held, ({ tenantId }) => tenantId, signIn);

/** The memberships a session holds: for an embedded (`lti`) session, only those in its connection's tenant. */
export const sessionMemberships = <B extends { tenantId: string }>(
  held: B[],
  { authStrategy, connectionTenantId }: { authStrategy: string; connectionTenantId: string | null },
): B[] => (authStrategy === 'lti' ? held.filter(({ tenantId }) => tenantId === connectionTenantId) : held);

/**
 * Sets the actor with the admitted memberships alone: the request knows nothing of a tenant that refuses this sign-in.
 * Runs after the guard set `db`.
 */
export const setAdmittedUserActor = async (ctx: Context<Env>, actor: UserActor, held: Env['Variables']['memberships']): Promise<void> => {
  const admitted = await admitUserMemberships(ctx, actor, held);
  ctx.set('memberships', admitted);
  ctx.set('actor', { ...actor, bindings: admitted });
};

/** Sets a service account's actor with its stored bindings, or none while its tenant serves no one. */
export const setAdmittedServiceActor = async (ctx: Context<Env>, actor: ServiceActor): Promise<void> => {
  ctx.set('actor', { ...actor, bindings: await admitByTenant(ctx, actor.bindings, () => actor.tenantId) });
};
