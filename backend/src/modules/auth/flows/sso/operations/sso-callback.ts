// review:unreviewed

import { isFederationKey } from 'shared';
import { AppError } from '#/core/error';
import { getFederation } from '#/modules/auth/core/federations/federations';
import { exchangeFederationCode } from '#/modules/auth/flows/sso/helpers/federation-client';
import { readStateCookie } from '#/modules/auth/flows/sso/helpers/state-cookie';
import { completeSsoSignIn } from '#/modules/auth/flows/sso/operations/complete-sso-sign-in';
import type { SsoCallbackContext } from '#/modules/auth/flows/sso/sso-schema';

/**
 * Resumes the SSO round trip that `state` names, from the state cookie that holds its federation, verifier and nonce.
 * @throws AppError 400 `sso_failed` when the federation answered an error, 401 `invalid_state` without a matching
 *   state cookie, and what the exchange and the completion throw.
 */
export const finishSso = async (ctx: SsoCallbackContext) => {
  const { code, state, iss, error } = ctx.req.valid('query');

  const roundTrip = readStateCookie(ctx, state);
  const authMethod = roundTrip?.federation ?? 'sso';

  if (error || !code) throw new AppError(400, 'sso_failed', 'error', { meta: { authMethod, error: error ?? null } });
  if (!roundTrip || !isFederationKey(roundTrip.federation)) throw new AppError(401, 'invalid_state', 'error', { meta: { authMethod } });

  const federation = getFederation(roundTrip.federation);
  const claims = await exchangeFederationCode(federation, { code, state, iss, codeVerifier: roundTrip.codeVerifier, nonce: roundTrip.nonce });

  return completeSsoSignIn(ctx, { federation, claims, roundTrip });
};
