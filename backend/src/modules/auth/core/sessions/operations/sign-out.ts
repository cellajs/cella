// review:unreviewed

import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { recordAct } from '#/modules/activities/record-act';
import { type CookieName, deleteAuthCookie, getAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { asksForEmbeddedSession, resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import { spendCookieToken } from '#/modules/auth/core/tokens/cookie-tokens';
import { deleteHeldLink } from '#/modules/auth/core/tokens/link-tokens';
import { linkTokenKinds } from '#/modules/auth/core/tokens/token-policies';
import { endDemosOf } from '#/modules/tenants/operations/end-demo';
import { deleteAccounts } from '#/modules/user/operations/delete-accounts';
import { log } from '#/utils/logger';

// Cookies of a sign-in in progress and held links, cleared on non-embedded sign-out: the next person at this browser finds none.
const signedOutCookies: CookieName[] = [
  'session-step-up',
  'magic',
  'magic-requested',
  'mfa-challenge',
  'totp-setup',
  'passkey-challenge',
  'sso-state',
  'sso-recovery',
  'sso-add-identity',
  'invitation',
  ...linkTokenKinds.map((kind) => `${kind}-held` as const),
];

/**
 * Signs out the active session (or cancels a pending MFA challenge), ending demo tenants and deleting anonymous accounts.
 * All database writes run before deleting cookies to keep retries safe.
 * @throws AppError 401 (no session or MFA challenge) or 409 `last_admin`.
 */
export async function signOutOp(ctx: RequestContext) {
  const embedded = asksForEmbeddedSession(ctx);
  if (!embedded) {
    // Drop any held magic link; session-scoped add-identity tokens expire with the session.
    await deleteHeldLink(ctx, 'magic');

    if (getAuthCookie(ctx, 'mfa-challenge')) {
      await spendCookieToken(ctx, 'mfa-challenge', { deleteCookie: 'by-caller' });
      log.info('User mfa canceled');

      // MFA cancellation carries no session cookie; clearing cookies completes sign-out.
      if (!getAuthCookie(ctx, 'session')) {
        deleteSignedOutCookies(ctx, embedded);
        return;
      }
    }
  }

  try {
    const { session, user } = await resolveSession(ctx);
    if (session.authMethod === 'anonymous') {
      await endDemosOf(ctx, { user });
      await deleteAccounts(ctx, { userIds: [session.userId] });
    } else {
      // Embedded iframe sign-out revokes only this session while preserving OAuth sessions and push subscriptions.
      const reason = embedded ? 'iframe_closed' : 'sign_out';
      await revokeSessions(ctx, { userId: session.userId, sessionIds: [session.id], reason, by: session.userId });
    }
    log.info('User signed out', { userId: session.userId, anonymous: session.authMethod === 'anonymous' });
    await recordAct('auth.sign_out', { outcome: 'success', actorId: session.userId, subject: { entityType: 'user', id: session.userId } });
  } catch (err) {
    // Clear cookies on 401 (no active session); preserve them on unexpected read/write failures.
    if (err instanceof AppError && err.status === 401) deleteSignedOutCookies(ctx, embedded);
    throw err;
  }
  deleteSignedOutCookies(ctx, embedded);
}

// Keep the embedded browser key cookie shared by sibling iframes.
function deleteSignedOutCookies(ctx: RequestContext, embedded: boolean) {
  if (embedded) return;
  deleteAuthCookie(ctx, 'session');
  for (const name of signedOutCookies) if (getAuthCookie(ctx, name)) deleteAuthCookie(ctx, name);
}
