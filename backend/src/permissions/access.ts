import type { Access } from 'shared';
import type { Actor, ActorBinding } from '#/core/context';

/**
 * The guard-populated context fields the access helpers read; the engine's `actorId` is a user's or a service account's
 * id, and `shareCode` the share code a visitor's request presents.
 */
export interface AccessContext {
  var: { actor?: Pick<Actor, 'id' | 'bindings' | 'scopes'>; isSystemAdmin?: boolean; shareCode?: string };
}

/**
 * The context vars of a person's actor judged by `memberships` alone, as an LTI launch carries them: no token mask and
 * no system admin power. `accessFrom` reads them like a guard's.
 */
export const membershipActorVars = <B extends ActorBinding>(personId: string, memberships: B[]) => ({
  actor: { kind: 'user' as const, id: personId, bindings: memberships, scopes: null },
  isSystemAdmin: false,
});

/**
 * Actor AND grants in one object for every check and list read. Hand-assembling one risks pairing one
 * actor's grants with another's identity. A share code counts for a visitor alone: an actor's access drops it.
 */
export const accessFrom = (ctx: AccessContext): Access<ActorBinding> =>
  ctx.var.actor
    ? {
        actorId: ctx.var.actor.id,
        isSystemAdmin: ctx.var.isSystemAdmin === true,
        memberships: ctx.var.actor.bindings,
        scopes: ctx.var.actor.scopes,
      }
    : { visitor: true, ...(ctx.var.shareCode && { shareCode: ctx.var.shareCode }) };

/** The access without system admin power, for a check that grants none, as the relay authorizes a collaborative edit. */
export const withoutSystemAdmin = (access: Access<ActorBinding>): Access<ActorBinding> =>
  'visitor' in access ? access : { ...access, isSystemAdmin: false };

/** The access without the access scopes of its API key or access token: the actor's grants alone decide. */
export const withoutScopes = (access: Access<ActorBinding>): Access<ActorBinding> => ('visitor' in access ? access : { ...access, scopes: null });
