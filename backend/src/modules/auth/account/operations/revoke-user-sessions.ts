// review:unreviewed

import type { UserContext } from '#/core/context';
import { recordAct } from '#/modules/activities/record-act';
import { requireRecoveryTarget } from '#/modules/auth/account/operations/require-recovery-target';
import { sendAccountSecurityEmail } from '#/modules/auth/core/helpers/send-account-security-email';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import { findGrantsByUser } from '#/modules/oauth-server/oauth-server-queries';
import { revokeGrant } from '#/modules/oauth-server/revoke-grant';

/**
 * Revokes all sessions and OAuth app grants for a target user.
 * @throws Same errors as `requireRecoveryTarget`.
 */
export async function revokeUserSessionsOp(ctx: UserContext, userId: string) {
  const user = await requireRecoveryTarget(ctx, userId);

  const ended = await revokeSessions(ctx, { userId, all: true, reason: 'admin_revoke', by: ctx.var.user.id });
  for (const { row } of await findGrantsByUser(ctx, { userId })) await revokeGrant(ctx, { grantId: row.id });
  if (ended.length > 0) sendAccountSecurityEmail(user, 'admin-sessions-revoked');
  await recordAct('auth.sessions_revoked', {
    outcome: 'success',
    subject: { entityType: 'user', id: userId },
    details: { reason: 'admin_revoke', count: ended.length },
  });

  return { revoked: ended.length };
}
