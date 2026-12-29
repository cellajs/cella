// review:unreviewed

import { isFederationKey } from 'shared';
import { AppError } from '#/core/app-error';
import { requireFederation } from '#/modules/auth/core/federations/federations';
import { exchangeFederationCode } from '#/modules/auth/flows/sso/helpers/federation-client';
import { takeStateCookie } from '#/modules/auth/flows/sso/helpers/state-cookie';
import { completeSsoSignIn } from '#/modules/auth/flows/sso/operations/complete-sso-sign-in';
import type { SsoCallbackContext } from '#/modules/auth/flows/sso/sso-schema';

/**
 * Resumes the SSO round trip identified by `state` from the state cookie holding its federation, verifier, and nonce.
 * @throws AppError 400 `sso_failed` when the federation returned an error, 401 `invalid_state` without a matching
 *   state cookie, and errors thrown by the code exchange or sign-in completion.
 */
export async function ssoCallbackOp(ctx: SsoCallbackContext) {
  const { code, state, iss, error } = ctx.req.valid('query');

  const roundTrip = takeStateCookie(ctx, state);
  const authMethod = roundTrip?.federation ?? 'sso';

  if (error || !code) throw new AppError(400, 'sso_failed', 'error', { meta: { authMethod, error: error ?? null } });
  if (!roundTrip || !isFederationKey(roundTrip.federation)) throw new AppError(401, 'invalid_state', 'error', { meta: { authMethod } });

  const federation = requireFederation(roundTrip.federation);
  const claims = await exchangeFederationCode(federation, { code, state, iss, codeVerifier: roundTrip.codeVerifier, nonce: roundTrip.nonce });

  return completeSsoSignIn(ctx, { federation, claims, roundTrip });
}
