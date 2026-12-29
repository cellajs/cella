// review:unreviewed

import { z } from '@hono/zod-openapi';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { decodeProtectedHeader, type JSONWebKeySet } from 'jose';
import Provider, { type Adapter, type AdapterPayload, errors } from 'oidc-provider';
import { accessScopes, isSwitchOn } from 'shared';
import { type OAuthClientKind, oauthClientKinds } from 'shared/oauth-consent';
import { isUuid } from 'shared/utils/entity-id';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { loadLtiKeySet } from '#/lib/lti-key-set';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { findLtiInstallationByClient } from '#/modules/lti-platform/lti-platform-queries';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { deleteGrant } from '#/modules/oauth-server/oauth-server-queries';
import { oidcPayloadsTable } from '#/modules/oauth-server/oidc-payloads-db';
import { revokeGrant } from '#/modules/oauth-server/revoke-grant';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { hashToken } from '#/utils/hash-token';
import { getIsoDate, isoDateIn } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether these redirect URIs lead to a program on the user's own computer (RFC 8252 §7.3). The provider then treats the client
 * as `native`: any port passes, and every request asks for consent. A mix returns false: the provider rejects a `native` client
 * with another `http` host or an `https` loopback host.
 */
export function redirectsToLoopback(redirectUris: readonly string[]): boolean {
  const urls = redirectUris.map((redirectUri) => URL.parse(redirectUri));
  const hostsOf = (protocol: string) => urls.flatMap((url) => (url?.protocol === protocol ? [url.hostname] : []));
  const httpHosts = hostsOf('http:');
  return httpHosts.length > 0 && httpHosts.every((host) => loopbackHosts.has(host)) && !hostsOf('https:').some((host) => loopbackHosts.has(host));
}

/** LTI installation metadata attached to an LTI token client (`id` is the installation service account id). */
const ltiInstallationMetadataSchema = z.object({ id: z.string(), organization_id: z.string(), granted_scopes: z.array(z.enum(accessScopes.all)) });

type LtiInstallationMetadata = z.infer<typeof ltiInstallationMetadataSchema>;

/** Adapter-managed client metadata properties rejected if supplied by a client metadata document. */
export const appClientProperties = ['client_kind', 'lti_installation'] as const;

/** Returns the adapter-assigned client kind, defaulting to `cimd` for metadata-document clients. */
export function clientKindOf(client: object): OAuthClientKind {
  if ('clientIdMetadataDocument' in client) return 'cimd';
  const kind = 'client_kind' in client ? client.client_kind : undefined;
  return oauthClientKinds.find((clientKind) => clientKind === kind) ?? 'cimd';
}

/** Returns the LTI installation metadata for an LTI client, or null for other client kinds. */
export function ltiInstallationOf(client: object): LtiInstallationMetadata | null {
  if (clientKindOf(client) !== 'lti' || !('lti_installation' in client)) return null;
  return ltiInstallationMetadataSchema.safeParse(client.lti_installation).data ?? null;
}

/** Models stored by SHA-256 hash of their token value with `jti` stripped from the payload. */
const hashedModels = new Set(['AuthorizationCode', 'RefreshToken']);

/** `node-oidc-provider` adapter backed by `oidc_payloads`, with `Client` lookups routed to app tables. */
export class DrizzleAdapter implements Adapter {
  private readonly name: string;
  private readonly hashed: boolean;

  constructor(name: string) {
    this.name = name;
    this.hashed = hashedModels.has(name);
  }

  private rowId(id: string): string {
    return this.hashed ? hashToken(id) : id;
  }

  private modelRows(...conditions: SQL[]): SQL | undefined {
    return and(eq(oidcPayloadsTable.type, this.name), ...conditions);
  }

  async upsert(id: string, payload: AdapterPayload, expiresIn?: number): Promise<void> {
    const expiresAt = expiresIn ? isoDateIn(new TimeSpan(expiresIn, 's')) : null;
    const { jti: _value, ...withoutValue } = payload;
    const row = {
      type: this.name,
      id: this.rowId(id),
      payload: this.hashed ? withoutValue : payload,
      grantId: payload.grantId ?? null,
      accountId: payload.accountId ?? null,
      uid: payload.uid ?? null,
      expiresAt,
    };
    // Concurrent requests with the same client assertion can both pass lookup; only the first insert succeeds.
    if (this.name === 'ReplayDetection') {
      const [stored] = await baseDb.insert(oidcPayloadsTable).values(row).onConflictDoNothing().returning({ id: oidcPayloadsTable.id });
      if (!stored) throw new errors.InvalidClientAuth('client assertion tokens must only be used once');
      return;
    }
    // Preserve `consumedAt` on upsert; already-consumed tokens stay consumed.
    await baseDb
      .insert(oidcPayloadsTable)
      .values(row)
      .onConflictDoUpdate({ target: [oidcPayloadsTable.type, oidcPayloadsTable.id], set: row });
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    if (this.name === 'Client') return findClient(id);
    const [row] = await baseDb
      .select()
      .from(oidcPayloadsTable)
      .where(this.modelRows(eq(oidcPayloadsTable.id, this.rowId(id))))
      .limit(1);
    if (!row) return undefined;
    return this.hashed ? { ...toPayload(row), jti: id } : toPayload(row);
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    const [row] = await baseDb
      .select()
      .from(oidcPayloadsTable)
      .where(this.modelRows(eq(oidcPayloadsTable.uid, uid)))
      .limit(1);
    return row ? toPayload(row) : undefined;
  }

  /** Unused because device authorization is not enabled. */
  async findByUserCode(_userCode: string): Promise<AdapterPayload | undefined> {
    return undefined;
  }

  /** Atomically marks a payload consumed; replays revoke the grant and all its tokens. */
  async consume(id: string): Promise<void> {
    const rowId = this.rowId(id);
    const [spent] = await baseDb
      .update(oidcPayloadsTable)
      .set({ consumedAt: getIsoDate() })
      .where(this.modelRows(eq(oidcPayloadsTable.id, rowId), isNull(oidcPayloadsTable.consumedAt)))
      .returning({ id: oidcPayloadsTable.id });
    if (spent) return;

    const [replayed] = await baseDb
      .select({ grantId: oidcPayloadsTable.grantId })
      .from(oidcPayloadsTable)
      .where(this.modelRows(eq(oidcPayloadsTable.id, rowId)))
      .limit(1);
    if (replayed?.grantId) await revokeGrant({ var: { db: baseDb } }, { grantId: replayed.grantId });
    throw new errors.InvalidGrant(`${this.name} already consumed`);
  }

  /** Deletes a payload row and invalidates cached guard decisions when deleting a grant. */
  async destroy(id: string): Promise<void> {
    if (this.name === 'Grant') {
      const accountId = await deleteGrant({ var: { db: baseDb } }, { grantId: id });
      if (accountId) invalidateCache.grant(accountId, id);
      return;
    }
    await baseDb.delete(oidcPayloadsTable).where(this.modelRows(eq(oidcPayloadsTable.id, this.rowId(id))));
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    await baseDb.delete(oidcPayloadsTable).where(this.modelRows(eq(oidcPayloadsTable.grantId, grantId)));
  }
}

/** Client metadata read by the provider; `client_kind` identifies the source table. */
interface ProviderClientMetadata extends AdapterPayload {
  client_kind: Exclude<OAuthClientKind, 'cimd'>;
  lti_installation?: LtiInstallationMetadata;
}

/** Looks up a client without caching; disabled accounts and redirect URI changes take effect immediately. */
async function findClient(id: string): Promise<ProviderClientMetadata | undefined> {
  // Exclude LTI registrations here; they have no secret and must not pass as public code-flow clients.
  const [app] = await baseDb
    .select()
    .from(oauthClientsTable)
    .where(and(eq(oauthClientsTable.id, id), isNull(oauthClientsTable.ltiToolConfig)))
    .limit(1);
  if (app) {
    return {
      client_id: app.id,
      client_name: app.name,
      client_secret: app.secretHash ?? undefined,
      token_endpoint_auth_method: app.secretHash ? 'client_secret_basic' : 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      redirect_uris: app.redirectUris,
      application_type: redirectsToLoopback(app.redirectUris) ? 'native' : 'web',
      logo_uri: app.logoUri ?? undefined,
      client_kind: 'registered',
    };
  }
  const assertion = tokenRequestAssertion();
  const lti = assertion ? await findLtiTokenClient(id, assertion) : undefined;
  if (lti) return lti;

  // Guard the UUID column against metadata document URLs; LTI installations use JWT assertions, not API keys.
  if (!isUuid(id)) return undefined;
  const [account] = await baseDb
    .select()
    .from(serviceAccountsTable)
    .where(and(eq(serviceAccountsTable.id, id), eq(serviceAccountsTable.status, 'active'), isNull(serviceAccountsTable.oauthClientId)))
    .limit(1);
  if (!account) return undefined;
  return {
    client_id: account.id,
    client_name: account.name,
    // Placeholder secret marks the client confidential; `compareClientSecret` checks API key hashes.
    client_secret: 'hashed',
    token_endpoint_auth_method: 'client_secret_basic',
    grant_types: ['client_credentials'],
    response_types: [],
    redirect_uris: [],
    client_kind: 'service',
  };
}

/** Extracts `client_assertion` on token endpoint requests; LTI clients authenticate only at `/token`. */
function tokenRequestAssertion(): string | undefined {
  const oidc = Provider.ctx?.oidc;
  const assertion = oidc?.route === 'token' ? oidc.params?.client_assertion : undefined;
  return typeof assertion === 'string' ? assertion : undefined;
}

/** Loads an LTI client with inline JWKS via `loadLtiKeySet`; oidc-provider never fetches tool URLs directly. */
async function findLtiTokenClient(id: string, assertion: string): Promise<ProviderClientMetadata | undefined> {
  if (!isSwitchOn({ feature: 'ltiPlatform' })) return undefined;
  const found = await findLtiInstallationByClient({ var: { db: baseDb } }, { clientId: id });
  if (found?.account.status !== 'active' || !found.client.requestedScopes?.length) return undefined;

  const signer = { id, jwksUri: found.client.jwksUri, meta: { clientId: id } };
  const jwks: JSONWebKeySet = await loadLtiKeySet(signer, kidOf(assertion)).catch((err) => {
    if (!(err instanceof AppError)) throw err;
    log.info('LTI key set unreadable at the token endpoint', { clientId: id, reason: err.meta?.reason });
    return { keys: [] };
  });
  return {
    client_id: id,
    client_name: found.client.name,
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_signing_alg: 'RS256',
    grant_types: ['client_credentials'],
    response_types: [],
    redirect_uris: [],
    jwks,
    client_kind: 'lti',
    lti_installation: { id: found.account.id, organization_id: found.account.organizationId, granted_scopes: found.installation.grantedScopes },
  };
}

/** Returns the JWT `kid` header from an assertion, or undefined if missing or malformed. */
function kidOf(assertion: string): string | undefined {
  try {
    return decodeProtectedHeader(assertion).kid;
  } catch {
    return undefined;
  }
}

function toPayload(row: typeof oidcPayloadsTable.$inferSelect): AdapterPayload {
  return { ...row.payload, ...(row.consumedAt && { consumed: Math.floor(new Date(row.consumedAt).getTime() / 1000) }) };
}
