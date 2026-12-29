// review:unreviewed

import { generateRandomCodeVerifier, generateRandomNonce, generateRandomState } from 'oauth4webapi';
import { isFederationKey } from 'shared';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { type Federation, requireFederation } from '#/modules/auth/core/federations/federations';
import { setAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { requireCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { createFederationAuthorizationUrl } from '#/modules/auth/flows/sso/helpers/federation-client';
import type { SsoRoundTrip, SsoStartContext } from '#/modules/auth/flows/sso/sso-schema';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const dbCtx = { var: { db: baseDb } };

/** How long a round trip may stay at the federation: an account creation or an MFA enrollment there takes minutes. */
const roundTripLifetime = new TimeSpan(15, 'm');

/**
 * Starts an SSO round trip through an institution's connection, which sends the browser straight to its IdPs.
 * @throws AppError 404 `not_found` for an unknown connection, 403 `sso_not_active` for one that does not serve
 *   (`connectionServes`), and what `startRoundTrip` throws.
 */
export async function startSsoOp(ctx: SsoStartContext, connectionId: string) {
  const connection = await findConnectionById(dbCtx, { id: connectionId });
  if (connection?.kind !== 'sso' || !isFederationKey(connection.federation)) {
    throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });
  }
  // Rejected here before redirecting: the federation's error pages never return to the app.
  if (!(await connectionServes(connection))) throw new AppError(403, 'sso_not_active', 'warn', { meta: { connectionId: connection.id } });

  return startRoundTrip(ctx, {
    federation: requireFederation(connection.federation),
    connectionId: connection.id,
    loginHint: connection.config.idpEntityIds?.join(',') || undefined,
  });
}

/**
 * Starts an SSO round trip through a federation, whose picker lists its institutions.
 * @throws AppError 404 `not_found` for an unknown federation, and what `startRoundTrip` throws.
 */
export function startSsoFederationOp(ctx: SsoStartContext, federation: string) {
  if (!isFederationKey(federation)) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'federation' } });
  return startRoundTrip(ctx, { federation: requireFederation(federation) });
}

interface RoundTripTarget {
  federation: Federation;
  connectionId?: string;
  loginHint?: string;
}

/**
 * Stores state, verifier, nonce and connection in the state cookie and redirects to the federation. The cookie contains
 * no user id and is overwritten on each start to keep request headers bounded.
 * @throws AppError 401 `sso-add-identity_not_found` for an identity add whose token this browser's session does not hold.
 */
async function startRoundTrip(ctx: SsoStartContext, { federation, connectionId, loginHint }: RoundTripTarget) {
  const { kind, redirectPath } = ctx.req.valid('query');

  const state = generateRandomState();
  const codeVerifier = generateRandomCodeVerifier();
  const nonce = generateRandomNonce();
  const url = await createFederationAuthorizationUrl(federation, { state, codeVerifier, nonce, loginHint });

  if (kind === 'add-identity') {
    // An identity add starts from the account page, which displays its rejections.
    ctx.set('errorPagePath', '/account');
    const [addIdentityToken, { user, session }] = await Promise.all([requireCookieToken(ctx, 'sso-add-identity'), resolveSession(ctx)]);
    const ofOtherSession = addIdentityToken.userId !== user.id || addIdentityToken.sessionId !== session.id;
    if (ofOtherSession) throw new AppError(401, 'sso-add-identity_not_found', 'warn');
  }

  // Normalized now: a raw path can percent-encode past the 4096 octets a browser keeps of a cookie.
  const roundTrip: SsoRoundTrip = {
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
}
