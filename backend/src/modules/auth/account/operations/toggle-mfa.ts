// review:unreviewed

import type { RequestContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import { findStepUp, stepUpRequired } from '#/modules/auth/core/step-up/operations/find-step-up';
import { mfaFactorRules } from '#/modules/auth/flows/mfa/operations/factor-rules';
import { requireSignedInUser } from '#/modules/user/operations/require-signed-in-user';
import { findMfaRequired, updateUserMfa } from '#/modules/user/user-queries';

/**
 * Toggles MFA for the current user; enabling it revokes the other sessions whose sign-in proved no second factor.
 * It also replaces this session: the new session secret ends any copy of this session's cookie.
 * @returns Updated user payload matching `getMe`, reflecting the new MFA flag and session timestamp.
 */
export async function toggleMfaOp(ctx: RequestContext & UserContext, mfaRequired: boolean) {
  const { user, session } = ctx.var;

  const { factor, methods } = await findStepUp(ctx, 'account');

  // Serialize MFA toggle and session revocations against concurrent factor deletions.
  const { updatedUser, changed } = await mfaFactorRules.locked(user.id, async (txCtx) => {
    if (mfaRequired) {
      await mfaFactorRules.requireCanEnable(txCtx, user.id);
      // `factor` steps up the mfa session issued below; an SSO-proven session has none and must step up first.
      if (!factor) throw stepUpRequired(methods);
    }
    // Read under lock to send security email and event only when this request flips the flag.
    const changed = (await findMfaRequired(txCtx, { userId: user.id, memberOfAny: 'any' })) !== mfaRequired;
    const updated = await updateUserMfa(txCtx, { id: user.id, mfaRequired });
    // The account was deleted while this request ran, and its sessions with it.
    if (!updated) throw new AppError(401, 'no_session', 'warn');
    if (updated.mfaRequired) {
      // Revoke other sessions first while this session is still active to preserve this browser's push subscription.
      await revokeSessions(txCtx, { userId: user.id, all: true, kind: 'regular', except: session.id, reason: 'mfa_enabled', by: user.id });
      await revokeSessions(txCtx, { userId: user.id, sessionIds: [session.id], reason: 'replaced', by: user.id });
    }
    return { updatedUser: updated, changed };
  });

  invalidateCache.user(user.id);

  if (updatedUser.mfaRequired && factor) {
    // Overwrite the session cookie (one Set-Cookie per name, RFC 6265bis 4.1.1).
    // Current session is already revoked; clear the cookie if issuing the new session throws (e.g., admin IP check).
    await setUserSession(ctx, user, session.authMethod, { steppedUpVia: factor, connectionId: session.connectionId }).catch((err) => {
      deleteAuthCookie(ctx, 'session');
      throw err;
    });
  }

  if (changed) {
    sendAccountSecurityEmail(user, mfaRequired ? 'mfa-enabled' : 'mfa-disabled');
    await recordSecurityEvent(mfaRequired ? 'auth.mfa_enabled' : 'auth.mfa_disabled', {
      outcome: 'success',
      subject: { entityType: 'user', id: user.id },
      details: { factor: factor ?? null },
    });
  }

  return requireSignedInUser(ctx);
}
