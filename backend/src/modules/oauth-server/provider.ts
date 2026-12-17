// review:unreviewed

import { eq } from 'drizzle-orm';
import Provider, { type Configuration, errors, type KoaContextWithOIDC } from 'oidc-provider';
import { type AccessScope, accessScopes, appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { guardedFetch } from '#/lib/guarded-fetch';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { chargeLimiter } from '#/middlewares/rate-limiter/buckets';
import { clientMetadataFetchLimiter } from '#/middlewares/rate-limiter/limiters';
import { amrOf, cookieSecrets, knownAuthMethods, stepUpProofs } from '#/modules/auth/core';
import { appClientProperties, clientKindOf, DrizzleAdapter, ltiInstallationOf } from '#/modules/oauth-server/adapter';
import { usedGrantRefusal } from '#/modules/oauth-server/grant-policy';
import { appInteractionPolicy } from '#/modules/oauth-server/interaction-policy';
import { readSigningJwks } from '#/modules/oauth-server/keystore';
import { findGrantSignIn } from '#/modules/oauth-server/oauth-server-queries';
import { parseResource, resourceUri } from '#/modules/oauth-server/resources';
import { revokeGrant } from '#/modules/oauth-server/revoke-grant';
import { apiKeyRefusal } from '#/modules/service-accounts/helpers/api-key';
import { findApiKeyWithAccount } from '#/modules/service-accounts/service-accounts-queries';
import { usersTable } from '#/modules/user/user-db';
import { hashToken } from '#/utils/hash-token';
import { log } from '#/utils/logger';
import { safeEqual } from '#/utils/safe-equal';

const hourSeconds = 60 * 60;
const daySeconds = 24 * hourSeconds;

/** How long a presented client assertion may still be valid: a leaked assertion stays redeemable once for that long. */
const maxAssertionLifetimeSeconds = 5 * 60;

const authorizationRoutes = new Set(['authorization', 'pushed_authorization_request']);

/** The API key a token request authenticated with, set by client authentication before the resource lookup reads it. */
const presentedKeys = new WeakMap<object, { id: string; scopes: readonly AccessScope[]; tenantId: string }>();

/** The scopes a token may carry: never more than its API key or LTI installation holds. */
function grantableScopes(ctx: object, client: object): readonly AccessScope[] {
  const kind = clientKindOf(client);
  if (kind === 'lti') return ltiInstallationOf(client)?.granted_scopes ?? [];
  if (kind !== 'service') return accessScopes.offered;
  const key = presentedKeys.get(ctx);
  // No recorded key means client authentication did not run for this request: grant nothing.
  if (!key) return [];
  return accessScopes.offered.filter((scope) => accessScopes.covers(key.scopes, scope));
}

/**
 * Checks an LTI tool's token request and maps its service scopes to access scopes.
 * Refuses a resource other than its own tenant's API, and a scope an admin did not grant, unknown ones included.
 */
function readLtiTokenRequest(ctx: KoaContextWithOIDC, client: object, resource: { type: string; tenantId: string }) {
  const installation = ltiInstallationOf(client);
  if (!installation) return;
  if (resource.type !== 'api' || resource.tenantId !== installation.tenant_id) throw new errors.InvalidTarget();
  if (!ctx.oidc.params) return;
  const asked = String(ctx.oidc.params.scope ?? '')
    .split(' ')
    .filter(Boolean);
  const refused = asked.find((scope) => scope !== ltiNrps.scope || !installation.granted_scopes.includes(ltiNrps.accessScope));
  if (refused) throw new errors.InvalidScope('requested scope is not granted', refused);
  // The grant handler reads `params.scope` after this and keeps only the scopes the resource lists.
  if (asked.length) ctx.oidc.params.scope = ltiNrps.accessScope;
}

/**
 * Claims this server adds to every access token, read by the guard; `amr` follows RFC 8176.
 * `auth_time` is when the proof the consent rested on was made, not the consent time.
 */
type IssuedTokenClaims =
  | {
      actor_kind: 'user';
      tenant_id: string;
      gid: string;
      auth_method: string | null;
      connection_id: string | null;
      amr: string[];
      auth_time?: number;
    }
  | { actor_kind: 'service_account'; tenant_id: string; key_id: string }
  | { actor_kind: 'installation'; tenant_id: string; installation_id: string };

/** The `amr` values of a grant's stamped sign-in; empty for an unknown method, and an unknown proof adds nothing. */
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

/** Whether the grant policy lets this code exchange or refresh go on; only a policy refusal revokes the grant. */
async function userMayUseGrant(sub: string, source: GrantSource | undefined): Promise<boolean> {
  if (!source) {
    const [user] = await baseDb.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, sub)).limit(1);
    return !!user;
  }
  const tenantIds = [source.resource].flat().map((uri) => (typeof uri === 'string' ? parseResource(uri)?.tenantId : null));
  if (!tenantIds.every((tenantId): tenantId is string => !!tenantId)) return false;

  const { connectionId } = source.grantId ? await findGrantSignIn({ var: { db: baseDb } }, { grantId: source.grantId }) : { connectionId: null };
  let refusal: string | null = null;
  for (const tenantId of tenantIds) {
    refusal ??= await usedGrantRefusal({ userId: sub, clientId: source.clientId ?? '', tenantId }, connectionId);
  }
  if (!refusal) return true;
  if (source.grantId) await revokeGrant({ var: { db: baseDb } }, { grantId: source.grantId });
  log.info('OAuth grant refused', { refusal, grantId: source.grantId });
  return false;
}

/** Charges the per-IP fetch budget of the request `server.ts` bound; a fetch outside a bound request is refused. */
async function allowClientMetadataFetch(ctx: KoaContextWithOIDC | undefined): Promise<boolean> {
  try {
    return await chargeLimiter(clientMetadataFetchLimiter);
  } catch (err) {
    // The interaction routes (no provider context) answer the limiter's own error.
    if (!ctx || !(err instanceof AppError) || err.status !== 429) throw err;
    ctx.set('Retry-After', String(err.meta?.retryAfter ?? 1));
    throw new TooManyFetches();
  }
}

/** Runs on every metadata document client, cached ones too: only the adapter sets a client's kind and installation. */
function allowClient(_ctx: KoaContextWithOIDC, client: object): boolean {
  const claimed = appClientProperties.find((property) => property in client);
  if (claimed) throw new errors.InvalidClientMetadata(`client_id metadata document must not set ${claimed}`);
  // A signing client makes the provider fetch its key set outside the guarded fetch: a document client uses `none`.
  if ('tokenEndpointAuthMethod' in client && client.tokenEndpointAuthMethod !== 'none') {
    throw new errors.InvalidClientMetadata('client_id metadata document must use token_endpoint_auth_method none');
  }
  return true;
}

/** Routes the provider's outbound fetch through `guardedFetch`; the dispatcher the provider sets goes unused. */
async function providerFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = input instanceof Request ? input.url : input.toString();
  const headers = Object.fromEntries(new Headers(init.headers));
  const { status, headers: answered, body } = await guardedFetch(url, { headers, signal: init.signal ?? undefined });
  return new Response(body.length ? new Uint8Array(body) : null, { status, headers: answered });
}

/** The authorization server: `node-oidc-provider` on the app's keystore and store. */
export async function createProvider(): Promise<Provider> {
  const jwks = await readSigningJwks();

  const configuration: Configuration = {
    adapter: DrizzleAdapter,
    jwks,
    fetch: providerFetch,
    cookies: { keys: cookieSecrets, long: { signed: true }, short: { signed: true } },
    clientAuthMethods: ['none', 'client_secret_basic', 'private_key_jwt'],
    // The one algorithm an LTI tool signs with (LTI Security Framework 1.0, section 6.1).
    enabledJWA: { clientAuthSigningAlgValues: ['RS256'] },
    // Keeps the adapter's own metadata on its clients; `allowClient` refuses a metadata document that sets any.
    extraClientMetadata: { properties: [...appClientProperties] },
    responseTypes: ['code'],
    // `openid` stays out: this server issues no ID tokens.
    scopes: [...accessScopes.offered],
    // One published audience: the provider's own check also accepts the token endpoint at the host a request names.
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
    // Subjects are public, and checking a sector identifier fetches its URI outside the fetch budget at every use.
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
        // Every token names its resource (RFC 8707 §2.1); an LTI tool sends none, and its tenant has one API.
        defaultResource: (ctx, client, oneOf) => {
          if (!oneOf && authorizationRoutes.has(ctx.oidc.route)) throw new errors.InvalidTarget('resource indicator is required');
          const installation = ltiInstallationOf(client);
          return installation ? resourceUri({ type: 'api', tenantId: installation.tenant_id }) : undefined;
        },
        useGrantedResource: () => true,
        getResourceServerInfo: (ctx, resourceIndicator, client) => {
          const resource = parseResource(resourceIndicator);
          if (!resource) throw new errors.InvalidTarget();
          // A service account acts in its own tenant: its token never names another tenant's resource.
          if (clientKindOf(client) === 'service' && presentedKeys.get(ctx)?.tenantId !== resource.tenantId) throw new errors.InvalidTarget();
          readLtiTokenRequest(ctx, client, resource);
          const scope = grantableScopes(ctx, client).join(' ');
          // The audience matches the guards' spelling, even for an origin or tenant id sent in another case.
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
      // A token without one of this deployment's resources is never minted; the verifier would refuse it anyway.
      if (!resource) throw new errors.InvalidTarget();
      if ('accountId' in token && token.accountId) {
        // The method and connection of the session that consented: a tenant's sign-in methods judge them.
        const signIn = await findGrantSignIn({ var: { db: baseDb } }, { grantId: token.grantId });
        return {
          actor_kind: 'user',
          tenant_id: resource.tenantId,
          gid: token.grantId,
          auth_method: signIn.authMethod,
          connection_id: signIn.connectionId,
          amr: amrOfStamp(signIn.authMethod, signIn.proof),
          ...(signIn.authTime && { auth_time: Math.floor(Date.parse(signIn.authTime) / 1000) }),
        } satisfies IssuedTokenClaims;
      }
      // An installed LTI tool acts as its installation, which `getResourceServerInfo` kept to its own tenant.
      const installation = ltiInstallationOf(ctx.oidc.client ?? {});
      if (installation)
        return { actor_kind: 'installation', tenant_id: resource.tenantId, installation_id: installation.id } satisfies IssuedTokenClaims;
      // Without a consenting person the token acts as a service account: the client must have presented its API key.
      const key = presentedKeys.get(ctx);
      if (!key) throw new errors.UnauthorizedClient('client_credentials is for service accounts and their API keys');
      return { actor_kind: 'service_account', tenant_id: resource.tenantId, key_id: key.id } satisfies IssuedTokenClaims;
    },
    renderError: async (ctx, out, error) => {
      // A client's own mistake is request noise; only the server's faults are warnings.
      const level = ctx.status >= 500 ? 'warn' : 'info';
      log[level]('OAuth provider error', { error: out.error, description: out.error_description, ...(level === 'warn' && { err: error }) });
      ctx.type = 'json';
      ctx.body = out;
    },
  };

  const provider = new Provider(appConfig.oauthUrl, configuration);
  provider.proxy = true;

  // An LTI tool asked for an LTI service scope: the token response names that scope, not its access scope.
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
      // Read here, not from the cached client: a disabled account stops minting the moment it is disabled.
      const found = await findApiKeyWithAccount({ var: { db: baseDb } }, { key: { hash: presented }, actorId: this.clientId });
      if (!found || apiKeyRefusal(found)) return false;
      const { apiKey, account } = found;
      const ctx = Provider.ctx;
      if (ctx) presentedKeys.set(ctx, { id: apiKey.id, scopes: apiKey.scopes, tenantId: account.tenantId });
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
