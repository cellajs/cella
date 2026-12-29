// review:unreviewed

import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { mailer } from '#/lib/mailer';
import { sendNamedEvent } from '#/lib/send-named-event';
import { isRecognizedBrowser } from '#/modules/auth/core/devices/operations/recognized-browser';
import { findFollowedInvitation } from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { hasPendingInvitation, maySignUp } from '#/modules/auth/core/invitations/operations/may-sign-up';
import { issueToken } from '#/modules/auth/core/tokens/issue-tokens';
import { rememberMagicLinkRequest } from '#/modules/auth/core/tokens/link-tokens';
import { tokenLinkUrl } from '#/modules/auth/core/tokens/token-policies';
import { findAddressGovernance } from '#/modules/connections/connections-queries';
import { findUserByEmail } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';
import { magicLinkEmail, ssoRequiredEmail } from '../../../../../../emails';

/** `emailMagicLink` may run after the response is sent: it reads and writes on the base pool. */
const dbCtx = { var: { db: baseDb } };

interface SendMagicLinkOpts {
  email: string;
  /** The page to return to after signing in. */
  redirectPath?: string;
  /** The connection whose institution asserted the address in this browser moments ago, and whether it proves the address. */
  asserted?: { connectionId: string; proven: boolean };
}

interface MagicLinkRequest extends Pick<SendMagicLinkOpts, 'asserted'> {
  /** Normalized. */
  email: string;
  redirectPath?: string;
  /** True for a browser that signed in to the account or at an institution that proves the address: either may learn the account exists. */
  knowsAccount: boolean;
  /** Token id generated before storage and stored in this browser's `magic-requested` cookie. */
  tokenId: string;
  /** The invitation to this address whose link this browser opened: the click accepts it on any device. */
  followedInvitationId: string | null;
}

/**
 * Emails the address a sign-in link, a sign-up link, a pointer to its institution's sign-in, or nothing.
 * A caller without `knowsAccount` gets the same 204, equally fast, whether or not the address has an account.
 * @throws AppError 403 `sso_required` in place of the pointer email, for a caller that knows the account.
 */
export async function sendMagicLinkOp(ctx: RequestContext, { email, redirectPath, asserted }: SendMagicLinkOpts) {
  const normalizedEmail = email.toLowerCase().trim();
  const followed = await findFollowedInvitation(ctx);
  const request: MagicLinkRequest = {
    email: normalizedEmail,
    // Validated again when the link signs in; an invalid path falls back to the default.
    redirectPath: safeRedirectPath(redirectPath, maxLength.field),
    asserted,
    knowsAccount: !!asserted?.proven || (await isRecognizedBrowser(ctx, normalizedEmail)),
    tokenId: generateId(),
    followedInvitationId: followed?.email.toLowerCase() === normalizedEmail ? followed.invitationId : null,
  };

  // Only a caller that may receive `sso_required` waits for `emailMagicLink`.
  if (request.knowsAccount) await emailMagicLink(request);
  else emailMagicLink(request).catch((err) => log.error('Failed to send magic link', { err }));

  // Opening the link in this browser signs in directly; elsewhere it asks for a confirmation first.
  rememberMagicLinkRequest(ctx, request.tokenId);
}

/**
 * Emails the link, the institution's pointer or nothing, depending on the address's account.
 * @throws AppError 403 `sso_required` in place of the pointer email, for a request that `knowsAccount`.
 */
async function emailMagicLink({ email, redirectPath, asserted, knowsAccount, tokenId, followedInvitationId }: MagicLinkRequest) {
  const existingUser = await findUserByEmail(dbCtx, { email });
  const invited = !existingUser && (await hasPendingInvitation(dbCtx, { email }));

  // Reject when the institution's policy disables magic links, unless that institution just asserted this address for recovery.
  if (existingUser) {
    const governance = await findAddressGovernance(dbCtx, { email });
    const excludesMagic = !!governance && governance.authMethods.length > 0 && !governance.authMethods.includes('magic');
    if (excludesMagic && governance.connectionId !== asserted?.connectionId) {
      const { connectionId, name: institution } = governance;
      const entryPath = `/auth/sso/${connectionId}`;
      // A stranger gets the 204 every address gets, and the pointer goes to the inbox.
      if (knowsAccount) throw new AppError(403, 'sso_required', 'warn', { meta: { connectionId, entryPath } });
      const statics = { name: existingUser.name, institution, entryUrl: `${appConfig.frontendUrl}${entryPath}` };
      mailer
        .sendEmails(ssoRequiredEmail, statics, [{ email, lng: existingUser.languageCode }])
        .catch((err) => log.error('Failed to send SSO-required email', { err }));
      log.info('Magic link rejected by the sign-in methods, institution entry emailed', { userId: existingUser.id, connectionId });
      return;
    }
  } else if (!invited && !(await maySignUp(dbCtx, { email, assertedThrough: asserted?.connectionId }))) {
    // An address that may not sign up gets the same 204 as a real request, to prevent email enumeration.
    log.info('Magic link requested for unknown email');
    return;
  }

  // A sign-up link has no user yet; the click proves inbox access and creates the account.
  const userId = existingUser?.id ?? null;
  const magicToken = {
    id: tokenId,
    kind: 'magic' as const,
    userId,
    email,
    createdBy: userId,
    redirectPath,
    followedInvitationId,
    connectionId: asserted?.connectionId,
  };
  const { rawToken } = await issueToken(dbCtx, magicToken);
  // A sign-up link for an address without an account: the event holds no user and no tenant.
  if (!existingUser) sendNamedEvent('sign_up.started', { key: 'method', value: 'magic' });

  const magicLinkUrl = tokenLinkUrl('magic', rawToken);

  const staticProps = { magicLinkUrl, name: existingUser?.name ?? '', isNewUser: !existingUser, invited };
  const recipients = [{ email, lng: existingUser?.languageCode ?? appConfig.defaultLanguageCode }];

  mailer.sendEmails(magicLinkEmail, staticProps, recipients).catch((err) => log.error('Failed to send magic link email', { err }));

  if (appConfig.mode === 'development') console.info(`[magic-link] ${email} ${magicLinkUrl}`);

  log.info('Magic link created', { userId, signUp: !existingUser });
}
