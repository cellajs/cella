// review status:unreviewed

import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { AppError } from '#/core/error';
import { maxLength } from '#/db/utils/constraints';
import { setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { readCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { OAuthStartContext, RoundTrip } from '#/modules/auth/flows/oauth/oauth-schema';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

/** How long a round trip may stay at the provider: an account creation or an MFA enrollment there takes minutes. */
const roundTripLifetime = new TimeSpan(15, 'm');

type ProviderRedirect = Pick<RoundTrip, 'state' | 'provider' | 'codeVerifier' | 'nonce' | 'connectionId'> & { url: URL };

/**
 * Stores a round trip's `state` and flow context in the state cookie and redirects to the provider.
 * The cookie never names a user, and each start replaces it: repeated starts cannot grow the request headers.
 * @throws AppError 401 for a connect or a verify whose connect or verification token this browser does not hold.
 */
export const redirectToProvider = async (ctx: OAuthStartContext, { provider, url, state, codeVerifier, nonce, connectionId }: ProviderRedirect) => {
  const { kind, redirectPath: requestedPath } = ctx.req.valid('query');
  // Normalized now: a raw path can percent-encode past the 4096 octets a browser keeps of a cookie.
  const redirectPath = safeRedirectPath(requestedPath, maxLength.field);
  const roundTrip: RoundTrip = { state, provider, codeVerifier, nonce, kind, redirectPath, connectionId };

  if (kind === 'connect') {
    // A connect starts from the account page, which explains its refusals.
    ctx.set('errorPagePath', '/account');
    const [connectToken, { user, session }] = await Promise.all([readCookieToken(ctx, 'oauth-connect'), resolveSession(ctx)]);
    const ofOtherSession = connectToken.userId !== user.id || connectToken.sessionId !== session.id;
    if (ofOtherSession) throw new AppError(401, 'oauth-connect_not_found', 'warn');
  }

  if (kind === 'verify') {
    // The callback checks the token again; the post-auth redirect travels on the token row.
    const token = await readCookieToken(ctx, 'oauth-verification');
    roundTrip.redirectPath = token.redirectPath ?? undefined;
  }

  const stringifiedContent = JSON.stringify(roundTrip);

  setAuthCookie(ctx, 'oauth-state', stringifiedContent, roundTripLifetime);

  log.info('User redirected to OAuth provider', { authMethod: 'oauth', provider, kind });

  return ctx.redirect(url.toString(), 302);
};
