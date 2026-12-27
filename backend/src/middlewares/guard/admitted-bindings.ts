// review:unreviewed

import type { Context } from 'hono';
import type { DbContext, Env, GuardVariables, UserActor } from '#/core/context';
import { rejectingConnection } from '#/middlewares/guard/rejecting-connection';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { statusRejection } from '#/modules/tenants/tenant-serving';
import type { TenantModel } from '#/modules/tenants/tenants-db';

/** How a person signed in, which their tenants' sign-in methods judge. */
export type SignedInPerson = Pick<UserActor, 'id' | 'authMethod' | 'connectionId'>;

/**
 * Returns why the tenant rejects the actor's bindings, or null if admitted.
 * @param signIn - Omitted for service accounts and pre-session checks (not subject to sign-in methods).
 * @returns Rejection details (including `connectionId` when sign-in methods reject), or null when admitted.
 */
export const admissionRejection = async (
  ctx: DbContext,
  tenant: TenantModel | undefined,
  signIn?: SignedInPerson,
): Promise<{ connectionId?: string } | null> => {
  if (statusRejection(tenant) || !tenant) return {};
  const connection = signIn ? await rejectingConnection(ctx, signIn, tenant) : undefined;
  return connection ? { connectionId: connection.id } : null;
};

/** A person's memberships in the tenants that admit this sign-in now. */
export const admitUserMemberships = async <B extends { organizationId: string }>(ctx: DbContext, signIn: SignedInPerson, held: B[]): Promise<B[]> => {
  const organizationIds = [...new Set(held.map(({ organizationId }) => organizationId))];
  const rejections = new Map(
    await Promise.all(organizationIds.map(async (id) => [id, await admissionRejection(ctx, await loadTenant(id), signIn)] as const)),
  );
  return held.filter(({ organizationId }) => !rejections.get(organizationId));
};

/** The memberships a session holds: for an embedded (`lti`) session, only those in its connection's organization. */
export const sessionMemberships = <B extends { organizationId: string }>(
  held: B[],
  { authMethod, connectionOrganizationId }: { authMethod: string; connectionOrganizationId: string | null },
): B[] => (authMethod === 'lti' ? held.filter(({ organizationId }) => organizationId === connectionOrganizationId) : held);

/** Sets the actor with admitted memberships only (hiding tenants that reject this sign-in); requires `db`. */
export const setAdmittedUserActor = async (ctx: Context<Env>, actor: UserActor, held: GuardVariables['memberships']): Promise<void> => {
  const admitted = await admitUserMemberships(ctx, actor, held);
  ctx.set('memberships', admitted);
  ctx.set('actor', { ...actor, bindings: admitted });
};
