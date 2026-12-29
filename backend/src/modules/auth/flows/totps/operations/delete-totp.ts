// review:unreviewed

import type { UserContext } from '#/core/context';
import { recordAct } from '#/modules/activities/record-act';
import { sendAccountSecurityEmail } from '#/modules/auth/core/helpers/send-account-security-email';
import { mfaFactorRules } from '#/modules/auth/flows/mfa/operations/factor-rules';
import { deleteTotp } from '#/modules/auth/flows/totps/totps-queries';

/**
 * Deletes the user's authenticator app and emails the user; without one it changes nothing.
 * @throws AppError 400 `mfa_factor_in_use` while MFA is on.
 */
export async function deleteTotpOp(ctx: UserContext) {
  const { user } = ctx.var;

  // With MFA on, the delete rolls back: the authenticator app stays until MFA is turned off.
  const deleted = await mfaFactorRules.deleteFactor(user.id, (txCtx) => deleteTotp(txCtx, { userId: user.id }));
  if (!deleted) return;

  sendAccountSecurityEmail(user, 'totp-deleted');
  await recordAct('auth.factor_removed', {
    outcome: 'success',
    subject: { entityType: 'user', id: user.id },
    details: { factor: 'totp' },
  });
}
