// review status:unreviewed

import { generateRandomCodeVerifier, generateRandomNonce, generateRandomState } from 'oauth4webapi';
import type { EnabledOAuthProvider } from 'shared';
import type { BaseOAuthProviders } from 'shared/config-builder/types';
import { AppError } from '#/core/error';
import { providerDeadline } from '#/modules/auth/flows/oauth/helpers/code-flow';
import { readOAuthCookie } from '#/modules/auth/flows/oauth/helpers/oauth-cookie';
import { type ProviderProfile, transformGithubProfile, transformOidcClaims } from '#/modules/auth/flows/oauth/helpers/provider-profile';
import {
  type GithubUserEmailProps,
  type GithubUserProps,
  githubAuth,
  googleAuth,
  microsoftAuth,
  OAuthCodeExchangeError,
  type ProviderGrant,
} from '#/modules/auth/flows/oauth/helpers/providers';
import type { OAuthCallbackContext, OAuthStartContext } from '#/modules/auth/flows/oauth/oauth-schema';
import { redirectToProvider } from '#/modules/auth/flows/oauth/operations/redirect-to-provider';
import { runOAuthCallback } from '#/modules/auth/flows/oauth/operations/run-oauth-callback';

interface OAuthProviderEntry {
  client: typeof githubAuth;
  scopes: string[];
  fetchUser: (grant: ProviderGrant) => Promise<ProviderProfile>;
}

const verifiedProfile = async ({ claims }: ProviderGrant) => {
  if (!claims) throw new OAuthCodeExchangeError(new Error('id_token claims missing'));
  return transformOidcClaims(claims);
};

// Google and Microsoft need `openid` for an id_token, which carries the nonce the callback validates.
const oauthProviders = {
  github: {
    client: githubAuth,
    scopes: ['user:email'],
    fetchUser: async ({ accessToken }) => {
      const init = { headers: { Authorization: `Bearer ${accessToken}` }, signal: providerDeadline() };
      const [userResponse, emailsResponse] = await Promise.all([
        fetch('https://api.github.com/user', init),
        fetch('https://api.github.com/user/emails', init),
      ]);
      const user = (await userResponse.json()) as GithubUserProps;
      const emails = (await emailsResponse.json()) as GithubUserEmailProps[];
      return transformGithubProfile(user, emails);
    },
  },
  google: { client: googleAuth, scopes: ['openid', 'profile', 'email'], fetchUser: verifiedProfile },
  microsoft: { client: microsoftAuth, scopes: ['openid', 'profile', 'email'], fetchUser: verifiedProfile },
} satisfies Record<BaseOAuthProviders, OAuthProviderEntry>;

/**
 * Sends the browser to the provider with a fresh `state` and PKCE verifier, plus a nonce for an OIDC provider.
 * @throws AppError 503 `oauth_not_configured` when the environment has no client id and secret for the provider.
 */
export const startOAuth = async (ctx: OAuthStartContext, provider: BaseOAuthProviders) => {
  const { client, scopes } = oauthProviders[provider];
  if (!client.configured) throw new AppError(503, 'oauth_not_configured', 'warn', { meta: { authMethod: provider } });
  const state = generateRandomState();
  const flow = { codeVerifier: generateRandomCodeVerifier(), ...(client.oidc && { nonce: generateRandomNonce() }) };
  const url = await client.createAuthorizationURL(state, scopes, flow);

  return redirectToProvider(ctx, { provider, url, state, ...flow });
};

/**
 * Resumes the round trip `state` names: exchanges the code, reads the profile and runs the flow its cookie holds.
 * @throws AppError 400 `oauth_failed` when the provider answered an error, 401 `invalid_state` without a matching state
 *   cookie, 401 `invalid_proof` when the provider refuses the code, 401 `oauth_failed` when the exchange or the
 *   profile read fails otherwise, and what the flow throws.
 */
export const finishOAuth = async (ctx: OAuthCallbackContext, provider: BaseOAuthProviders) => {
  const { code, state, iss, error } = ctx.req.valid('query');
  const { client, fetchUser } = oauthProviders[provider];
  // The route's `xEnabledBy` switch refuses a provider this app has off.
  const authMethod = provider as EnabledOAuthProvider;

  const roundTrip = readOAuthCookie(ctx, state);

  if (error || !code) throw new AppError(400, 'oauth_failed', 'error', { meta: { authMethod } });

  // The cookie must come from this provider's start and hold its verifier, which ties the code to this browser.
  if (!roundTrip || roundTrip.provider !== provider || !roundTrip.codeVerifier) {
    throw new AppError(401, 'invalid_state', 'error', { meta: { authMethod } });
  }

  try {
    const { codeVerifier, nonce } = roundTrip;
    const grant = await client.validateAuthorizationCode({ code, state, iss }, { codeVerifier, nonce });
    const profile = await fetchUser(grant);

    return await runOAuthCallback(ctx, roundTrip, profile, authMethod);
  } catch (error) {
    if (error instanceof AppError) throw error;

    const type = error instanceof OAuthCodeExchangeError ? 'invalid_proof' : 'oauth_failed';
    throw new AppError(401, type, 'error', { meta: { authMethod }, ...(error instanceof Error ? { originalError: error } : {}) });
  }
};
