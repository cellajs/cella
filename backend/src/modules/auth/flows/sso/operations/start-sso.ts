import { generateRandomCodeVerifier, generateRandomNonce, generateRandomState } from 'oauth4webapi';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { type Federation, getFederation, isFederationKey } from '#/modules/auth/core/federations/federations';
import type { OAuthStartContext } from '#/modules/auth/flows/oauth/oauth-schema';
import { handleOAuthInitiation } from '#/modules/auth/flows/oauth/operations/handle-oauth-initiation';
import { createFederationAuthorizationUrl } from '#/modules/auth/flows/sso/helpers/federation-client';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';

const dbCtx = { var: { db: baseDb } };

/** Where an SSO round trip starts: an institution's connection (pinned to its IdPs), or a federation at large. */
export type SsoTarget = { connectionId: string } | { federation: string };

/**
 * Starts an SSO round trip: resolves the federation (and the connection, when the start names one), builds its
 * authorization URL and stores the round trip's state, verifier, nonce and connection in the state cookie.
 * @throws AppError 404 `not_found` for an unknown connection or federation, 403 `sso_not_active` for a connection
 *   that does not serve (`connectionServes`), 400 `invalid_request` for a flow kind SSO does not run, and
 *   `getFederation`'s refusal.
 */
export const startSso = async (ctx: OAuthStartContext, target: SsoTarget) => {
  const { kind } = ctx.req.valid('query');
  // No verification mail (the assertion is the proof) and no invitation pinning (an invitation resumes after the sign-in).
  if (kind !== 'auth' && kind !== 'connect') throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'unsupported_flow' } });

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

  return handleOAuthInitiation(ctx, { provider: federation.key, url, state, codeVerifier, nonce, connectionId });
};
