// review:unreviewed

import type { RequestContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import { readStepUp, stepUpRequired } from '#/modules/auth/core/step-up/operations/read-step-up';
import { mfaFactorRules } from '#/modules/auth/flows/mfa/operations/factor-rules';
import { readSignedInUser } from '#/modules/user/operations/read-signed-in-user';
import { findMfaRequired, updateUserMfa } from '#/modules/user/user-queries';

/**
 * Turns MFA on or off; turning it on ends the other regular sessions and replaces this session with an mfa session.
 * @returns The user as `getMe` returns it, with the new MFA flag and the new session's sign-in time.
 */
export async function toggleMfaOp(ctx: RequestContext & UserContext, mfaRequired: boolean) {
  const { user, session } = ctx.var;

  const { factor, methods } = await readStepUp(ctx, 'account');

  // The flag and the sessions it ends change together, after a factor delete that got the lock first.
  const { updatedUser, changed } = await mfaFactorRules.locked(user.id, async (txCtx) => {
    if (mfaRequired) {
      await mfaFactorRules.requireCanEnable(txCtx, user.id);
      // `factor` steps up the mfa session minted below; an SSO-proven session has none and must step up first.
      if (!factor) throw stepUpRequired(methods);
    }
    // Read under the lock. The account's user is emailed only for a switch this request flipped.
    const changed = (await findMfaRequired(txCtx, { userId: user.id, memberOfAny: 'any' })) !== mfaRequired;
    const updated = await updateUserMfa(txCtx, { id: user.id, mfaRequired });
    // The account was deleted while this request ran, and its sessions with it.
    if (!updated) throw new AppError(401, 'no_session', 'warn');
    if (updated.mfaRequired) {
      // The other sessions first: this browser keeps its pushes while its own session is active.
      await revokeSessions(txCtx, { userId: user.id, all: true, kind: 'regular', except: session.id, reason: 'mfa_enabled', by: user.id });
      await revokeSessions(txCtx, { userId: user.id, sessionIds: [session.id], reason: 'replaced', by: user.id });
    }
    return { updatedUser: updated, changed };
  });

  invalidateCache.user(user.id);

  if (updatedUser.mfaRequired && factor) {
    // The mfa session's cookie overwrites this session's: one Set-Cookie per name (RFC 6265bis 4.1.1).
    // This session is revoked already: a sign-in that throws (a system admin outside the allowlist) clears its cookie.
    await setUserSession(ctx, user, session.authMethod, 'mfa', { steppedUpVia: factor, connectionId: session.connectionId }).catch((err) => {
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

  return readSignedInUser(ctx);
}
