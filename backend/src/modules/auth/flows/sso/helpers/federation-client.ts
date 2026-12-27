// review:unreviewed

import * as oauth from 'oauth4webapi';
import { AppError } from '#/core/app-error';
import type { Federation } from '#/modules/auth/core/federations/federations';
import {
  type AuthorizationResponse,
  authorizationResponseParams,
  authorizationUrl,
  federationDeadline,
  isFederationRejection,
} from '#/modules/auth/flows/sso/helpers/code-flow';
import { log } from '#/utils/logger';

/** The verified id_token claims with userinfo over them; `sub`, `iss`, `acr` and `auth_time` stay the id_token's. */
export type SsoClaims = Record<string, unknown> & { sub: string; iss: string };

/** Tests hand in a `fetch`; production uses the global one. */
export interface FederationClientOpts {
  fetch?: typeof fetch;
}

const requestOptions = (options: FederationClientOpts) => ({
  signal: federationDeadline(),
  ...(options.fetch ? { [oauth.customFetch]: options.fetch } : {}),
});

const discovered = new Map<string, Promise<oauth.AuthorizationServer>>();

/** One discovery per federation and process: oauth4webapi keys its JWKS cache on the returned object. */
const discoverFederation = (federation: Federation, options: FederationClientOpts = {}): Promise<oauth.AuthorizationServer> => {
  const pending = discovered.get(federation.key);
  if (pending) return pending;

  const issuer = new URL(federation.issuer);
  const discovery = oauth.discoveryRequest(issuer, requestOptions(options)).then((response) => oauth.processDiscoveryResponse(issuer, response));
  discovery.catch(() => discovered.delete(federation.key));
  discovered.set(federation.key, discovery);
  return discovery;
};

/** Drops the cached discovery of a federation. */
export const forgetFederation = (key: string) => discovered.delete(key);

/** Makes `auth_time` a required id_token claim (OIDC Core §5.5): an asserted MFA's step-up is dated from it. */
const essentialClaims = JSON.stringify({ id_token: { auth_time: { essential: true } } });

interface AuthorizationUrlInput {
  state: string;
  codeVerifier: string;
  nonce: string;
  /** The institution's IdP entity ids, comma-separated: a single id skips the picker, several narrow it. */
  loginHint?: string;
}

/** The federation's authorization URL: PKCE S256, a nonce the id_token must echo and an essential `auth_time`. */
export const createFederationAuthorizationUrl = async (
  federation: Federation,
  { state, codeVerifier, nonce, loginHint }: AuthorizationUrlInput,
  options: FederationClientOpts = {},
): Promise<URL> => {
  const as = await discoverFederation(federation, options);
  if (!as.authorization_endpoint) throw new AppError(400, 'sso_failed', 'error', { meta: { authMethod: federation.key } });

  const { clientId, redirectUri, scopes } = federation;
  const url = await authorizationUrl(as.authorization_endpoint, { clientId, redirectUri, scopes, state, codeVerifier, nonce, loginHint });
  url.searchParams.set('claims', essentialClaims);
  return url;
};

interface CodeExchangeInput extends AuthorizationResponse {
  codeVerifier: string;
  nonce: string;
}

/**
 * Exchanges the code for the sign-in's claims; `iss` must identify the federation (RFC 9207) because the callback is shared.
 * @throws AppError 401 `invalid_proof` when the federation rejects the code or token verification fails.
 */
export const exchangeFederationCode = async (
  federation: Federation,
  { code, state, iss, codeVerifier, nonce }: CodeExchangeInput,
  options: FederationClientOpts = {},
): Promise<SsoClaims> => {
  const as = await discoverFederation(federation, options);
  const client: oauth.Client = { client_id: federation.clientId };
  const clientAuth =
    federation.clientAuthMethod === 'client_secret_post'
      ? oauth.ClientSecretPost(federation.clientSecret)
      : oauth.ClientSecretBasic(federation.clientSecret);

  try {
    const params = oauth.validateAuthResponse(as, client, authorizationResponseParams({ code, state, iss }), state);
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      clientAuth,
      params,
      federation.redirectUri,
      codeVerifier,
      requestOptions(options),
    );
    const tokens = await oauth.processAuthorizationCodeResponse(as, client, response, { requireIdToken: true, expectedNonce: nonce });
    // TLS vouches only for the token endpoint: the token itself is checked against the federation's keys.
    await oauth.validateApplicationLevelSignature(as, response, requestOptions(options));

    const idClaims = oauth.getValidatedIdTokenClaims(tokens);
    if (!idClaims) throw new AppError(401, 'invalid_proof', 'error', { meta: { authMethod: federation.key } });

    const userinfoResponse = await oauth.userInfoRequest(as, client, tokens.access_token, requestOptions(options));
    const userinfo = await oauth.processUserInfoResponse(as, client, idClaims.sub, userinfoResponse);

    return { ...idClaims, ...userinfo, sub: idClaims.sub, iss: idClaims.iss, acr: idClaims.acr, auth_time: idClaims.auth_time };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isFederationRejection(error)) {
      // Stale metadata or keys can fail a valid sign-in: the next sign-in rediscovers.
      forgetFederation(federation.key);
      log.warn('Federation code exchange failed', { authMethod: federation.key, error: error.message });
      throw new AppError(401, 'invalid_proof', 'error', { meta: { authMethod: federation.key }, originalError: error });
    }
    throw error;
  }
};
