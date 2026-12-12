// review status:unreviewed

import type { UserContext } from '#/core/context';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import { findUserSessions } from '#/modules/auth/core/sessions/sessions-queries';
import { requireStepUp } from '#/modules/auth/core/step-up/operations/read-step-up';

/**
 * Revokes the user's own sessions; a step-up for other sessions keeps a copied cookie from ending each new sign-in.
 * @throws AppError 403 `step_up_required` when other ids are named and this session is not stepped up.
 */
export async function revokeMySessionsOp(ctx: UserContext, ids: string[]) {
  const { user, session } = ctx.var;
  const currentSessionId = session.id;

  const otherIds = ids.filter((id) => id !== currentSessionId);
  const ownIds = ids.filter((id) => id === currentSessionId);

  if (otherIds.length) await requireStepUp(ctx, 'account');

  const [others, own] = await Promise.all([
    revokeSessions(ctx, { userId: user.id, sessionIds: otherIds, reason: 'other_session', by: user.id }),
    revokeSessions(ctx, { userId: user.id, sessionIds: ownIds, reason: 'sign_out', by: user.id }),
  ]);
  const subject = { entityType: 'user', id: user.id } as const;
  if (others.length) {
    await recordSecurityEvent('auth.sessions_revoked', { outcome: 'success', subject, details: { reason: 'other_session', count: others.length } });
  }
  if (own.length) await recordSecurityEvent('auth.sign_out', { outcome: 'success', subject });

  const results = [...others, ...own];
  const revokedIds = results.map((session) => session.id);

  return { results, refusedIds: ids.filter((id) => !revokedIds.includes(id)), signedOut: own.length > 0 };
}

/** Ends every session of the user besides this one, which the route's guard stepped up. */
export const endMyOtherSessions = async (ctx: UserContext) => {
  const sessions = await findUserSessions(ctx, { userId: ctx.var.user.id });
  const otherIds = sessions.flatMap(({ id }) => (id === ctx.var.session.id ? [] : [id]));
  await revokeMySessionsOp(ctx, otherIds);
};
