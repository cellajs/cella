// review:unreviewed

import type { Context } from 'hono';
import type { DbContext, Env, GuardVariables, UserActor } from '#/core/context';
import { refusingConnection } from '#/middlewares/guard/sign-in-methods';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { statusRefusal } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';

/** How a person signed in, which their tenants' sign-in methods judge. */
export type SignedInPerson = Pick<UserActor, 'id' | 'authMethod' | 'connectionId'>;

/**
 * Returns why the tenant rejects the actor's bindings, or null if admitted.
 * @param signIn - Omitted for service accounts and pre-session checks (not subject to sign-in methods).
 * @returns Rejection details (including `connectionId` when sign-in methods reject), or null when admitted.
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

/** A person's memberships in the tenants that admit this sign-in now. */
export const admitUserMemberships = async <B extends { tenantId: string }>(ctx: DbContext, signIn: SignedInPerson, held: B[]): Promise<B[]> => {
  const tenantIds = [...new Set(held.map(({ tenantId }) => tenantId))];
  const refusals = new Map(await Promise.all(tenantIds.map(async (id) => [id, await admissionRefusal(ctx, await loadTenant(id), signIn)] as const)));
  return held.filter(({ tenantId }) => !refusals.get(tenantId));
};

/** The memberships a session holds: for an embedded (`lti`) session, only those in its connection's tenant. */
export const sessionMemberships = <B extends { tenantId: string }>(
  held: B[],
  { authMethod, connectionTenantId }: { authMethod: string; connectionTenantId: string | null },
): B[] => (authMethod === 'lti' ? held.filter(({ tenantId }) => tenantId === connectionTenantId) : held);

/** Sets the actor with admitted memberships only (hiding tenants that reject this sign-in); requires `db`. */
export const setAdmittedUserActor = async (ctx: Context<Env>, actor: UserActor, held: GuardVariables['memberships']): Promise<void> => {
  const admitted = await admitUserMemberships(ctx, actor, held);
  ctx.set('memberships', admitted);
  ctx.set('actor', { ...actor, bindings: admitted });
};
