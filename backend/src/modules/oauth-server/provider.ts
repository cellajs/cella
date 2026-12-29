// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import Provider, { type Configuration, errors, type KoaContextWithOIDC } from 'oidc-provider';
import { type AccessScope, accessScopes, appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { guardedFetch } from '#/lib/guarded-fetch';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { chargeLimiter } from '#/middlewares/rate-limiter/buckets';
import { clientMetadataFetchLimiter } from '#/middlewares/rate-limiter/limiters';
import { amrOf, cookieSecrets, knownAuthMethods, stepUpProofs } from '#/modules/auth/core';
import { appClientProperties, clientKindOf, DrizzleAdapter, ltiInstallationOf, redirectsToLoopback } from '#/modules/oauth-server/adapter';
import { usedGrantRejection } from '#/modules/oauth-server/grant-policy';
import { appInteractionPolicy } from '#/modules/oauth-server/interaction-policy';
import { findSigningJwks } from '#/modules/oauth-server/keystore';
import { findGrantSignIn } from '#/modules/oauth-server/oauth-server-queries';
import { parseResource, type ResourceRef, resourceUri } from '#/modules/oauth-server/resources';
import { revokeGrant } from '#/modules/oauth-server/revoke-grant';
import type { issuedClaimsSchema } from '#/modules/oauth-server/verify-access-token';
import { apiKeyRejection } from '#/modules/service-accounts/helpers/api-key';
import { findApiKeyWithAccount } from '#/modules/service-accounts/service-accounts-queries';
import { usersTable } from '#/modules/user/user-db';
import { hashToken } from '#/utils/hash-token';
import { log } from '#/utils/logger';
import { safeEqual } from '#/utils/safe-equal';

const hourSeconds = 60 * 60;
const daySeconds = 24 * hourSeconds;

/** Maximum remaining lifetime allowed on `private_key_jwt` client assertions (5 minutes). */
const maxAssertionLifetimeSeconds = 5 * 60;

const authorizationRoutes = new Set(['authorization', 'pushed_authorization_request']);

/** Per-request API key authenticated in `compareClientSecret`, read during scope and claim assembly. */
const presentedKeys = new WeakMap<object, { id: string; scopes: readonly AccessScope[]; organizationId: string }>();

/** Returns the maximum scopes grantable to a token for the authenticated client. */
function grantableScopes(ctx: object, client: object): readonly AccessScope[] {
  const kind = clientKindOf(client);
  if (kind === 'lti') return ltiInstallationOf(client)?.granted_scopes ?? [];
  if (kind !== 'service') return accessScopes.offered;
  const key = presentedKeys.get(ctx);
  // No recorded key means client authentication did not run for this request: grant nothing.
  if (!key) return [];
  return accessScopes.offered.filter((scope) => accessScopes.covers(key.scopes, scope));
}

/** Validates an LTI tool token request against its organization API and granted scopes, mapping NRPS scope to `accessScope`. */
function readLtiTokenRequest(ctx: KoaContextWithOIDC, client: object, resource: ResourceRef) {
  const installation = ltiInstallationOf(client);
  if (!installation) return;
  if (resource.type !== 'api' || resource.organizationId !== installation.organization_id) throw new errors.InvalidTarget();
  if (!ctx.oidc.params) return;
  const asked = String(ctx.oidc.params.scope ?? '')
    .split(' ')
    .filter(Boolean);
  const rejected = asked.find((scope) => scope !== ltiNrps.scope || !installation.granted_scopes.includes(ltiNrps.accessScope));
  if (rejected) throw new errors.InvalidScope('requested scope is not granted', rejected);
  // The grant handler reads `params.scope` after this and keeps only the scopes the resource lists.
  if (asked.length) ctx.oidc.params.scope = ltiNrps.accessScope;
}

type IssuedClaims = z.input<typeof issuedClaimsSchema>;

/** Computes RFC 8176 `amr` values from recorded grant sign-in metadata. */
const amrOfStamp = (authMethod: string | null, proof: string | null) => {
  const method = knownAuthMethods.find((known) => known === authMethod);
  const stamp = stepUpProofs.find((known) => known === proof) ?? null;
  return method ? amrOf(method, stamp) : [];
};

/** The code or refresh token that `findAccount` receives at the token endpoint. */
interface GrantSource {
  clientId?: string;
  grantId?: string;
  resource?: unknown;
}

/** Verifies grant policy during code exchange or refresh, revoking the grant on policy rejection. */
async function userMayUseGrant(sub: string, source: GrantSource | undefined): Promise<boolean> {
  if (!source) {
    const [user] = await baseDb.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, sub)).limit(1);
    return !!user;
  }
  const organizationIds = [source.resource].flat().map((uri) => (typeof uri === 'string' ? parseResource(uri)?.organizationId : null));
  if (!organizationIds.every((organizationId): organizationId is string => !!organizationId)) return false;

  const signIn = source.grantId ? await findGrantSignIn({ var: { db: baseDb } }, { grantId: source.grantId }) : undefined;
  if (!signIn) return false;
  let rejection: string | null = null;
  for (const organizationId of organizationIds) {
    rejection ??= await usedGrantRejection({ userId: sub, clientId: source.clientId ?? '', organizationId }, signIn.connectionId);
  }
  if (!rejection) return true;
  if (source.grantId) await revokeGrant({ var: { db: baseDb } }, { grantId: source.grantId });
  log.info('OAuth grant rejected', { rejection, grantId: source.grantId });
  return false;
}

/** Charges the per-IP client metadata fetch limiter bound in `server.ts`; rejects unbound fetches. */
async function allowClientMetadataFetch(ctx: KoaContextWithOIDC | undefined): Promise<boolean> {
  try {
    return await chargeLimiter(clientMetadataFetchLimiter);
  } catch (err) {
    // Interaction routes have no OIDC context and rethrow the limiter's AppError directly.
    if (!ctx || !(err instanceof AppError) || err.status !== 429) throw err;
    ctx.set('Retry-After', String(err.meta?.retryAfter ?? 1));
    throw new TooManyFetches();
  }
}

/** Rejects CIMD metadata documents that set internal adapter fields or non-`none` auth methods, and makes a loopback client `native`. */
function allowClient(_ctx: KoaContextWithOIDC, client: { redirectUris?: readonly string[] }): boolean {
  const claimed = appClientProperties.find((property) => property in client);
  if (claimed) throw new errors.InvalidClientMetadata(`client_id metadata document must not set ${claimed}`);
  // Disallow signing auth methods on CIMD clients to prevent unguarded JWKS fetches.
  if ('tokenEndpointAuthMethod' in client && client.tokenEndpointAuthMethod !== 'none') {
    throw new errors.InvalidClientMetadata('client_id metadata document must use token_endpoint_auth_method none');
  }
  // A static document cannot list the port a desktop client binds, and a missing `application_type` means `web`.
  if (redirectsToLoopback(client.redirectUris ?? [])) Object.assign(client, { applicationType: 'native' });
  return true;
}

/** Routes oidc-provider outbound HTTP requests through `guardedFetch`. */
async function providerFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = input instanceof Request ? input.url : input.toString();
  const headers = Object.fromEntries(new Headers(init.headers));
  const { status, headers: responseHeaders, body } = await guardedFetch(url, { headers, signal: init.signal ?? undefined });
  return new Response(body.length ? new Uint8Array(body) : null, { status, headers: responseHeaders });
}

/** Creates the `node-oidc-provider` instance backed by the app keystore and Drizzle adapter. */
export async function createProvider(): Promise<Provider> {
  const jwks = await findSigningJwks();

  const configuration: Configuration = {
    adapter: DrizzleAdapter,
    jwks,
    fetch: providerFetch,
    cookies: { keys: cookieSecrets, long: { signed: true }, short: { signed: true } },
    clientAuthMethods: ['none', 'client_secret_basic', 'private_key_jwt'],
    // The one algorithm an LTI tool signs with (LTI Security Framework 1.0, section 6.1).
    enabledJWA: { clientAuthSigningAlgValues: ['RS256'] },
    // Preserve adapter-managed metadata properties; `allowClient` rejects them in CIMD documents.
    extraClientMetadata: { properties: [...appClientProperties] },
    responseTypes: ['code'],
    // `openid` stays out: this server issues no ID tokens.
    scopes: [...accessScopes.offered],
    // Restrict `aud` to the issuer or configured token endpoint and cap assertion lifetime.
    assertJwtClientAuthClaimsAndHeader: (ctx, claims) => {
      if (typeof claims.exp === 'number' && claims.exp - Date.now() / 1000 > maxAssertionLifetimeSeconds) {
        throw new errors.InvalidClientAuth('client assertion must expire within five minutes');
      }
      const [audience, ...more] = [claims.aud].flat();
      if (more.length || (audience !== appConfig.oauthUrl && audience !== ctx.oidc.provider.urlFor('token'))) {
        throw new errors.InvalidClientAuth('client assertion audience must be the issuer or the token endpoint');
      }
    },
    pkce: { required: () => true },
    // Disable sector identifier validation; subjects are public and validation bypasses the fetch budget.
    sectorIdentifierUriValidate: () => false,
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      userinfo: { enabled: false },
      revocation: { enabled: true },
      // The guards verify no DPoP proof: the server must neither advertise DPoP nor bind a token to a key.
      dPoP: { enabled: false },
      clientCredentials: { enabled: true },
      clientIdMetadataDocument: { enabled: true, ack: 'draft-03', allowFetch: allowClientMetadataFetch, allowClient },
      resourceIndicators: {
        enabled: true,
        // Require an explicit RFC 8707 resource on authorization routes; default LTI tools to their organization API.
        defaultResource: (ctx, client, oneOf) => {
          if (!oneOf && authorizationRoutes.has(ctx.oidc.route)) throw new errors.InvalidTarget('resource indicator is required');
          const installation = ltiInstallationOf(client);
          return installation ? resourceUri({ type: 'api', organizationId: installation.organization_id }) : undefined;
        },
        useGrantedResource: () => true,
        getResourceServerInfo: (ctx, resourceIndicator, client) => {
          const resource = parseResource(resourceIndicator);
          if (!resource) throw new errors.InvalidTarget();
          // Restrict service accounts to resources of their own organization.
          if (clientKindOf(client) === 'service' && presentedKeys.get(ctx)?.organizationId !== resource.organizationId)
            throw new errors.InvalidTarget();
          readLtiTokenRequest(ctx, client, resource);
          const scope = grantableScopes(ctx, client).join(' ');
          // Canonicalize `audience` to match guard verification regardless of input casing.
          return { scope, audience: resourceUri(resource), accessTokenFormat: 'jwt', accessTokenTTL: hourSeconds };
        },
      },
    },
    ttl: {
      AccessToken: hourSeconds,
      AuthorizationCode: 10 * 60,
      ClientCredentials: hourSeconds,
      Grant: 30 * daySeconds,
      Interaction: 10 * 60,
      RefreshToken: 30 * daySeconds,
      Session: daySeconds,
    },
    // Refresh tokens whenever the client may use them; MCP clients do not always ask for `offline_access`.
    issueRefreshToken: (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    rotateRefreshToken: true,
    // Codes and refresh tokens outlive the consenting browser session: a sign-out keeps authorized clients' access.
    expiresWithSession: () => false,
    interactions: {
      policy: appInteractionPolicy(),
      // Same origin as the API: the interaction cookie is scoped to this path, and the page under it reads the session.
      url: (_ctx, interaction) => `/oauth/interaction/${interaction.uid}`,
    },
    findAccount: async (_ctx, sub, token) => ((await userMayUseGrant(sub, token)) ? { accountId: sub, claims: async () => ({ sub }) } : undefined),
    extraTokenClaims: async (ctx, token) => {
      const aud = Array.isArray(token.aud) ? token.aud[0] : token.aud;
      const resource = parseResource(aud ?? '');
      // Reject unrecognized resource audiences before issuing a token.
      if (!resource) throw new errors.InvalidTarget();
      if ('accountId' in token && token.accountId) {
        // Include consenting session sign-in metadata for tenant auth-method checks.
        const signIn = await findGrantSignIn({ var: { db: baseDb } }, { grantId: token.grantId });
        if (!signIn) throw new errors.InvalidGrant('grant not found');
        return {
          actor_kind: 'user',
          organization_id: resource.organizationId,
          gid: token.grantId,
          auth_method: signIn.authMethod,
          connection_id: signIn.connectionId,
          amr: amrOfStamp(signIn.authMethod, signIn.proof),
          ...(signIn.authTime && { auth_time: Math.floor(Date.parse(signIn.authTime) / 1000) }),
        } satisfies IssuedClaims;
      }
      // Installed LTI tools authenticate as their organization's installation.
      const installation = ltiInstallationOf(ctx.oidc.client ?? {});
      if (installation)
        return { actor_kind: 'installation', organization_id: resource.organizationId, installation_id: installation.id } satisfies IssuedClaims;
      // Service account tokens require an API key authenticated in `compareClientSecret`.
      const key = presentedKeys.get(ctx);
      if (!key) throw new errors.UnauthorizedClient('client_credentials is for service accounts and their API keys');
      return { actor_kind: 'service_account', organization_id: resource.organizationId, key_id: key.id } satisfies IssuedClaims;
    },
    renderError: async (ctx, out, error) => {
      // Log 5xx provider faults at warn and 4xx client errors at info.
      const level = ctx.status >= 500 ? 'warn' : 'info';
      log[level]('OAuth provider error', { error: out.error, description: out.error_description, ...(level === 'warn' && { err: error }) });
      ctx.type = 'json';
      ctx.body = out;
    },
  };

  const provider = new Provider(appConfig.oauthUrl, configuration);
  provider.proxy = true;

  // Translate internal access scope back to the LTI NRPS scope URI in token responses.
  provider.use(async (ctx, next) => {
    await next();
    const body: unknown = ctx.body;
    if (ctx.oidc?.route !== 'token' || !ltiInstallationOf(ctx.oidc.client ?? {}) || !isRecord(body) || typeof body.scope !== 'string') return;
    body.scope = body.scope.split(' ').includes(ltiNrps.accessScope) ? ltiNrps.scope : '';
  });

  // Secrets are stored only as hashes; a service account's client secret is any of its active API keys.
  provider.Client.prototype.compareClientSecret = async function compare(this: { clientId: string; clientSecret?: string }, actual: string) {
    const presented = hashToken(actual);
    if (clientKindOf(this) === 'service') {
      // Verify API key and account status live on every token request.
      const found = await findApiKeyWithAccount({ var: { db: baseDb } }, { key: { hash: presented }, actorId: this.clientId });
      if (!found || apiKeyRejection(found)) return false;
      const { apiKey, account } = found;
      const ctx = Provider.ctx;
      if (ctx) presentedKeys.set(ctx, { id: apiKey.id, scopes: apiKey.scopes, organizationId: account.organizationId });
      return true;
    }
    return typeof this.clientSecret === 'string' && safeEqual(this.clientSecret, presented);
  };

  return provider;
}

class TooManyFetches extends Error {
  readonly error = 'too_many_requests';
  readonly error_description = 'too many client metadata document fetches from this address';
  readonly status = 429;
  readonly statusCode = 429;
  readonly expose = true;
  constructor() {
    super('too_many_requests');
    this.name = 'TooManyFetches';
  }
}
