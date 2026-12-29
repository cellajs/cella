// review:unreviewed

import type { UserContext } from '#/core/context';
import { recordAct } from '#/modules/activities/record-act';
import { sendAccountSecurityEmail } from '#/modules/auth/core/helpers/send-account-security-email';
import { mfaFactorRules } from '#/modules/auth/flows/mfa/operations/factor-rules';
import { deletePasskey } from '#/modules/auth/flows/passkeys/passkeys-queries';

/**
 * Deletes one of the user's passkeys and emails the user; a passkey id the user does not hold changes nothing.
 * @throws AppError 400 `mfa_factor_in_use` for the last passkey while MFA is on.
 */
export async function deletePasskeyOp(ctx: UserContext, passkeyId: string) {
  const { user } = ctx.var;

  // The delete rolls back when MFA is on and this was the last passkey: it stays until MFA is turned off.
  const deleted = await mfaFactorRules.deleteFactor(user.id, (txCtx) => deletePasskey(txCtx, { userId: user.id, id: passkeyId }));
  if (!deleted) return;

  sendAccountSecurityEmail(user, 'passkey-deleted', { passkeyName: deleted.nameOnDevice });
  await recordAct('auth.factor_removed', {
    outcome: 'success',
    subject: { entityType: 'user', id: user.id },
    details: { factor: 'passkey' },
  });
}
