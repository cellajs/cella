// review:unreviewed

import { generateRandomCodeVerifier, generateRandomNonce, generateRandomState } from 'oauth4webapi';
import { isFederationKey } from 'shared';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { type Federation, getFederation } from '#/modules/auth/core/federations/federations';
import { setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { readCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { createFederationAuthorizationUrl } from '#/modules/auth/flows/sso/helpers/federation-client';
import type { RoundTrip, SsoStartContext } from '#/modules/auth/flows/sso/sso-schema';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const dbCtx = { var: { db: baseDb } };

/** How long a round trip may stay at the federation: an account creation or an MFA enrollment there takes minutes. */
const roundTripLifetime = new TimeSpan(15, 'm');

/** Where an SSO round trip starts: an institution's connection (sent straight to its IdPs), or a federation at large. */
export type SsoTarget = { connectionId: string } | { federation: string };

/**
 * Starts an SSO round trip: stores its state, verifier, nonce and connection in the state cookie and redirects to the
 * federation. The cookie never names a user, and each start replaces it: repeated starts cannot grow the request headers.
 * @throws AppError 404 `not_found` for an unknown connection or federation, 403 `sso_not_active` for a connection
 *   that does not serve (`connectionServes`), 401 `sso-add-identity_not_found` for an identity add whose token this browser's
 *   session does not hold, and `getFederation`'s refusal.
 */
export const startSso = async (ctx: SsoStartContext, target: SsoTarget) => {
  const { kind, redirectPath } = ctx.req.valid('query');

  let federation: Federation;
  let connectionId: string | undefined;
  let loginHint: string | undefined;

  if ('connectionId' in target) {
    const connection = await findConnectionById(dbCtx, { id: target.connectionId });
    if (connection?.kind !== 'sso' || !isFederationKey(connection.federation)) {
      throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });
    }
    // Refused here, before the redirect: the federation's own refusal pages never return to the app.
    if (!(await connectionServes(connection))) throw new AppError(403, 'sso_not_active', 'warn', { meta: { connectionId: connection.id } });

    federation = getFederation(connection.federation);
    connectionId = connection.id;
    loginHint = connection.config.idpEntityIds?.join(',') || undefined;
  } else {
    if (!isFederationKey(target.federation)) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'federation' } });
    federation = getFederation(target.federation);
  }

  const state = generateRandomState();
  const codeVerifier = generateRandomCodeVerifier();
  const nonce = generateRandomNonce();
  const url = await createFederationAuthorizationUrl(federation, { state, codeVerifier, nonce, loginHint });

  if (kind === 'add-identity') {
    // An identity add starts from the account page, which explains its refusals.
    ctx.set('errorPagePath', '/account');
    const [addIdentityToken, { user, session }] = await Promise.all([readCookieToken(ctx, 'sso-add-identity'), resolveSession(ctx)]);
    const ofOtherSession = addIdentityToken.userId !== user.id || addIdentityToken.sessionId !== session.id;
    if (ofOtherSession) throw new AppError(401, 'sso-add-identity_not_found', 'warn');
  }

  // Normalized now: a raw path can percent-encode past the 4096 octets a browser keeps of a cookie.
  const roundTrip: RoundTrip = {
    state,
    federation: federation.key,
    codeVerifier,
    nonce,
    kind,
    redirectPath: safeRedirectPath(redirectPath, maxLength.field),
    connectionId,
  };
  setAuthCookie(ctx, 'sso-state', JSON.stringify(roundTrip), roundTripLifetime);

  log.info('User redirected to federation', { authMethod: federation.key, kind });

  // The URL is the authorization endpoint of a federation in `appConfig.federations`.
  return ctx.redirect(url.toString(), 302); // nosec
};
