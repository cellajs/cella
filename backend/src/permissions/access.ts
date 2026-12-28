// review:unreviewed

import type { Access } from 'shared';
import type { Actor, ActorBinding } from '#/core/context';

/** Context fields the guards set; `actor.id` is a user or service account id, `linkCode` the link code a visitor presents. */
export interface AccessContext {
  var: { actor?: Pick<Actor, 'id' | 'bindings' | 'scopes'>; linkCode?: string };
}

/** Context vars that make `accessFrom` judge a person by `memberships` alone, where no sign-in is at hand: no guard reads them. */
export const membershipActorVars = <B extends ActorBinding>(personId: string, memberships: B[]) => ({
  actor: { kind: 'user' as const, id: personId, bindings: memberships, scopes: null, authMethod: null, connectionId: null },
});

/** The actor and its bindings in one object for every check and list query; a link code counts for a visitor alone. */
export const accessFrom = (ctx: AccessContext): Access<ActorBinding> =>
  ctx.var.actor
    ? {
        actorId: ctx.var.actor.id,
        bindings: ctx.var.actor.bindings,
        scopes: ctx.var.actor.scopes,
      }
    : { visitor: true, ...(ctx.var.linkCode && { linkCode: ctx.var.linkCode }) };

/** The access without the access scopes of its API key or access token: the actor's bindings alone decide. */
export const withoutScopes = (access: Access<ActorBinding>): Access<ActorBinding> => ('visitor' in access ? access : { ...access, scopes: null });
