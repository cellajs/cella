// review:unreviewed

import type { UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { recordAct } from '#/modules/activities/record-act';
import { requireRecoveryTarget } from '#/modules/auth/account/operations/require-recovery-target';
import type { FactorMethod } from '#/modules/auth/core/auth-methods';
import { sendAccountSecurityEmail } from '#/modules/auth/core/helpers/send-account-security-email';
import { findHeldFactors } from '#/modules/auth/flows/mfa/mfa-queries';
import { mfaFactorRules } from '#/modules/auth/flows/mfa/operations/factor-rules';
import { deletePasskeysByUser } from '#/modules/auth/flows/passkeys/passkeys-queries';
import { deleteTotp } from '#/modules/auth/flows/totps/totps-queries';
import { updateUserMfa } from '#/modules/user/user-queries';

/**
 * Deletes all passkeys or the TOTP factor for a target user, disabling MFA if a required factor is deleted.
 * @throws Same errors as `requireRecoveryTarget`.
 */
export async function deleteUserFactorOp(ctx: UserContext, userId: string, factor: FactorMethod) {
  const user = await requireRecoveryTarget(ctx, userId);

  const { deleted, mfaDisabled } = await mfaFactorRules.locked(userId, async (txCtx) => {
    const deleted = factor === 'passkey' ? await deletePasskeysByUser(txCtx, { userId }) : (await deleteTotp(txCtx, { userId })) ? 1 : 0;
    const held = await findHeldFactors(txCtx, { userId });
    const mfaDisabled = !!held.mfaRequired && (!held.hasPasskey || !held.hasTotp);
    if (mfaDisabled) await updateUserMfa(txCtx, { id: userId, mfaRequired: false });
    return { deleted, mfaDisabled };
  });

  if (mfaDisabled) invalidateCache.user(userId);
  if (deleted > 0) sendAccountSecurityEmail(user, factor === 'passkey' ? 'admin-passkeys-removed' : 'admin-totp-removed');
  if (mfaDisabled) sendAccountSecurityEmail(user, 'mfa-disabled');

  const subject = { entityType: 'user', id: userId } as const;
  if (deleted > 0) await recordAct('auth.factor_removed', { outcome: 'success', subject, details: { factor } });
  if (mfaDisabled) await recordAct('auth.mfa_disabled', { outcome: 'success', subject, details: { factor } });

  return { deleted, mfaDisabled };
}
