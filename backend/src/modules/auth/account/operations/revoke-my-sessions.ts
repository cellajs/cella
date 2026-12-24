// review:unreviewed

import type { UserContext } from '#/core/context';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import { findUserSessions } from '#/modules/auth/core/sessions/sessions-queries';
import { requireStepUp } from '#/modules/auth/core/step-up/operations/find-step-up';

/**
 * Revokes the current user's sessions; revoking sessions other than the current one requires step-up.
 * @throws AppError 403 `step_up_required` when other session ids are included without a valid step-up.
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

  return { results, rejectedIds: ids.filter((id) => !revokedIds.includes(id)), signedOut: own.length > 0 };
}

/** Revokes all sessions of the current user except the current one; requires a stepped-up session. */
export const endMyOtherSessions = async (ctx: UserContext) => {
  const sessions = await findUserSessions(ctx, { userId: ctx.var.user.id });
  const otherIds = sessions.flatMap(({ id }) => (id === ctx.var.session.id ? [] : [id]));
  await revokeMySessionsOp(ctx, otherIds);
};
