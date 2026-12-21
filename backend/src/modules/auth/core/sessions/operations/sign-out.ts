// review:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { type CookieName, deleteAuthCookie, getAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { asksForEmbeddedSession, resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import { dropHeldLink, spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { linkTokenKinds } from '#/modules/auth/core/tokens/token-policies';
import { endDemosOf } from '#/modules/tenants/operations/end-demo';
import { deleteAccounts } from '#/modules/user/operations/delete-accounts';
import { log } from '#/utils/logger';

/** An invitation cookie left behind would show the next person on this browser the invited address and organization. */
const signedOutCookies: CookieName[] = [
  'session-step-up',
  'magic',
  'mfa-challenge',
  'invitation',
  ...linkTokenKinds.map((kind) => `${kind}-held` as const),
];

/** An embedded session keeps its browser key cookie: the other frames of the partition use it. */
const deleteSignedOutCookies = (ctx: RequestContext, embedded: boolean) => {
  if (embedded) return;
  deleteAuthCookie(ctx, 'session');
  for (const name of signedOutCookies) if (getAuthCookie(ctx, name)) deleteAuthCookie(ctx, name);
};

/**
 * Signs this browser out of the session the request asks for; signing out an anonymous session ends the demo it is the
 * admin of, then deletes its account.
 * Every write, a token spend included, runs before any cookie is deleted: a retry after a failure finishes the job.
 * @throws AppError 401 when the browser holds no such session and no MFA challenge; 409 `last_admin` when an
 * anonymous account is the last admin of an organization that is no demo.
 */
export const signOutOp = async (ctx: RequestContext) => {
  const embedded = asksForEmbeddedSession(ctx);
  if (!embedded) {
    // A pending magic link goes here; an identity add dies with the session below: its add-identity token serves only that session.
    await dropHeldLink(ctx, 'magic');

    if (getAuthCookie(ctx, 'mfa-challenge')) {
      await spendCookieToken(ctx, 'mfa-challenge', { deleteCookie: 'by-caller' });
      log.info('User mfa canceled');

      // A cancel from the MFA page carries no session cookie: ending the MFA challenge is the whole sign-out.
      if (!getAuthCookie(ctx, 'session')) {
        deleteSignedOutCookies(ctx, embedded);
        return;
      }
    }
  }

  try {
    const { session, user } = await resolveSession(ctx);
    if (session.authMethod === 'anonymous') {
      // Nothing could sign the account in again: the demo it holds ends with it.
      await endDemosOf(ctx, { user });
      await deleteAccounts(ctx, { userIds: [session.userId] });
    } else {
      // An embedded session ends with its iframe: the person leaves no browser, so their OAuth server sessions and pushes stay.
      const reason = embedded ? 'iframe_closed' : 'sign_out';
      await revokeSessions(ctx, { userId: session.userId, sessionIds: [session.id], reason, by: session.userId });
    }
    log.info('User signed out', { userId: session.userId, anonymous: session.authMethod === 'anonymous' });
    await recordSecurityEvent('auth.sign_out', { outcome: 'success', actorId: session.userId, subject: { entityType: 'user', id: session.userId } });
  } catch (err) {
    // The cookies go on a refusal, which leaves no active session to end; a failed read or write keeps them.
    if (err instanceof AppError && err.status === 401) deleteSignedOutCookies(ctx, embedded);
    throw err;
  }
  deleteSignedOutCookies(ctx, embedded);
};
