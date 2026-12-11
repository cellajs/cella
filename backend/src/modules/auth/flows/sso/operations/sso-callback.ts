// review status:unreviewed

import { AppError } from '#/core/error';
import { getFederation, isFederationKey } from '#/modules/auth/core/federations/federations';
import { readOAuthCookie } from '#/modules/auth/flows/oauth/helpers/oauth-cookie';
import type { OAuthCallbackContext } from '#/modules/auth/flows/oauth/oauth-schema';
import { exchangeFederationCode } from '#/modules/auth/flows/sso/helpers/federation-client';
import { completeSsoSignIn } from '#/modules/auth/flows/sso/operations/complete-sso-sign-in';

/**
 * Resumes the SSO round trip that `state` names, from the state cookie that holds its federation, verifier and nonce.
 * @throws AppError 400 `oauth_failed` when the federation answered an error, 401 `invalid_state` without a matching
 *   state cookie, and what the exchange and the completion throw.
 */
export const finishSso = async (ctx: OAuthCallbackContext) => {
  const { code, state, iss, error } = ctx.req.valid('query');

  const roundTrip = readOAuthCookie(ctx, state);
  const authMethod = roundTrip?.provider ?? 'sso';

  if (error || !code) throw new AppError(400, 'oauth_failed', 'error', { meta: { authMethod, error: error ?? null } });
  if (!roundTrip || !isFederationKey(roundTrip.provider) || !roundTrip.codeVerifier || !roundTrip.nonce) {
    throw new AppError(401, 'invalid_state', 'error', { meta: { authMethod } });
  }

  const federation = getFederation(roundTrip.provider);
  const claims = await exchangeFederationCode(federation, { code, state, iss, codeVerifier: roundTrip.codeVerifier, nonce: roundTrip.nonce });

  return completeSsoSignIn(ctx, { federation, claims, roundTrip });
};
