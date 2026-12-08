import type { Actor, DbContext } from '#/core/context';
import { isFederationKey } from '#/modules/auth/core';
import { findUserSsoConnection } from '#/modules/connections/connections-queries';
import type { TenantModel } from '#/modules/tenants/tenants-db';

type UserActor = Extract<Actor, { kind: 'user' }>;

/**
 * The tenant's connection when the person holds an identity through it and signed in another way, else undefined.
 * Another way is a method the tenant does not allow, or a federation sign-in through another connection.
 */
export const refusingConnection = async (
  ctx: DbContext,
  actor: Pick<UserActor, 'id' | 'authStrategy' | 'connectionId'>,
  tenant: TenantModel,
): Promise<{ id: string } | undefined> => {
  if (tenant.authStrategies.length === 0) return undefined;
  const strategy = actor.authStrategy ?? null;
  const allowed = !!strategy && tenant.authStrategies.includes(strategy);
  if (allowed && !isFederationKey(strategy)) return undefined;
  const connection = await findUserSsoConnection(ctx, { userId: actor.id, tenantId: tenant.id });
  return connection && (!allowed || actor.connectionId !== connection.id) ? connection : undefined;
};
