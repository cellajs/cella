import type { Access } from 'shared';
import type { Actor, ActorBinding } from '#/core/context';

/** Context fields the guards set; `actor.id` is a user or service account id, `shareCode` a visitor's share code. */
export interface AccessContext {
  var: { actor?: Pick<Actor, 'id' | 'bindings' | 'scopes'>; isSystemAdmin?: boolean; shareCode?: string };
}

/** Context vars that make `accessFrom` judge a person by `memberships` alone. */
export const membershipActorVars = <B extends ActorBinding>(personId: string, memberships: B[]) => ({
  actor: { kind: 'user' as const, id: personId, bindings: memberships, scopes: null },
  isSystemAdmin: false,
});

/** The actor and its bindings in one object for every check and list read; a share code counts for a visitor alone. */
export const accessFrom = (ctx: AccessContext): Access<ActorBinding> =>
  ctx.var.actor
    ? {
        actorId: ctx.var.actor.id,
        isSystemAdmin: ctx.var.isSystemAdmin === true,
        bindings: ctx.var.actor.bindings,
        scopes: ctx.var.actor.scopes,
      }
    : { visitor: true, ...(ctx.var.shareCode && { shareCode: ctx.var.shareCode }) };

/** The access without system admin power, for a check that grants none. */
export const withoutSystemAdmin = (access: Access<ActorBinding>): Access<ActorBinding> =>
  'visitor' in access ? access : { ...access, isSystemAdmin: false };

/** The access without the access scopes of its API key or access token: the actor's bindings alone decide. */
export const withoutScopes = (access: Access<ActorBinding>): Access<ActorBinding> => ('visitor' in access ? access : { ...access, scopes: null });
