// review:unreviewed

import { z } from '@hono/zod-openapi';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { decodeProtectedHeader, type JSONWebKeySet } from 'jose';
import Provider, { type Adapter, type AdapterPayload, errors } from 'oidc-provider';
import { accessScopes, isSwitchOn } from 'shared';
import { type OAuthClientKind, oauthClientKinds } from 'shared/oauth-consent';
import { isUuid } from 'shared/utils/entity-id';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { readLtiKeySet } from '#/lib/lti-key-set';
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

/** The installation an LTI tool's token rests on, with its tenant and the scopes an admin granted. */
const ltiInstallationMetadataSchema = z.object({ id: z.string(), tenant_id: z.string(), granted_scopes: z.array(z.enum(accessScopes.all)) });

type LtiInstallationMetadata = z.infer<typeof ltiInstallationMetadataSchema>;

/** Client metadata the provider reads; `client_kind` names the table the adapter read the client from. */
interface ProviderClientMetadata extends AdapterPayload {
  client_kind: Exclude<OAuthClientKind, 'cimd'>;
  lti_installation?: LtiInstallationMetadata;
}

/** Metadata the adapter adds: `allowClient` in `provider.ts` refuses a metadata document that sets one of them. */
export const appClientProperties = ['client_kind', 'lti_installation'] as const;

/**
 * The kind the adapter read a client with, else `cimd`, a client identified by its metadata document.
 * The secret check, the scope cap and the consent page read a client's kind here and nowhere else.
 */
export function clientKindOf(client: object): OAuthClientKind {
  if ('clientIdMetadataDocument' in client) return 'cimd';
  const kind = 'client_kind' in client ? client.client_kind : undefined;
  return oauthClientKinds.find((clientKind) => clientKind === kind) ?? 'cimd';
}

/** The installation an LTI client acts as; null for every other client. */
export function ltiInstallationOf(client: object): LtiInstallationMetadata | null {
  if (clientKindOf(client) !== 'lti' || !('lti_installation' in client)) return null;
  return ltiInstallationMetadataSchema.safeParse(client.lti_installation).data ?? null;
}

/** A token request's `client_assertion`: an LTI registration is a client only at the token endpoint. */
function tokenRequestAssertion(): string | undefined {
  const oidc = Provider.ctx?.oidc;
  const assertion = oidc?.route === 'token' ? oidc.params?.client_assertion : undefined;
  return typeof assertion === 'string' ? assertion : undefined;
}

/** The `kid` an assertion names; undefined for none or a value that is no JWT, which client authentication refuses. */
function kidOf(assertion: string): string | undefined {
  try {
    return decodeProtectedHeader(assertion).kid;
  } catch {
    return undefined;
  }
}

/** The provider never fetches an LTI tool's addresses: its key set comes inline, read through the guarded fetch. */
async function findLtiTokenClient(id: string, assertion: string): Promise<ProviderClientMetadata | undefined> {
  if (!isSwitchOn({ feature: 'ltiPlatform' })) return undefined;
  const found = await findLtiInstallationByClient({ var: { db: baseDb } }, { clientId: id });
  if (found?.account.status !== 'active' || !found.client.requestedScopes?.length) return undefined;

  const signer = { id, jwksUri: found.client.jwksUri, meta: { clientId: id } };
  const jwks: JSONWebKeySet = await readLtiKeySet(signer, kidOf(assertion)).catch((err) => {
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
    lti_installation: { id: found.account.id, tenant_id: found.account.tenantId, granted_scopes: found.installation.grantedScopes },
  };
}

/** Uncached: a disabled account or a changed redirect URI counts at once in every process. */
async function findClient(id: string): Promise<ProviderClientMetadata | undefined> {
  // An LTI registration holds no secret: if read here, it would pass as a public client with a code flow.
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
      // A registered app acts for the people who consent to it; only a service account acts on its own.
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      redirect_uris: app.redirectUris,
      logo_uri: app.logoUri ?? undefined,
      client_kind: 'registered',
    };
  }
  const assertion = tokenRequestAssertion();
  const lti = assertion ? await findLtiTokenClient(id, assertion) : undefined;
  if (lti) return lti;

  // The uuid column refuses a non-UUID id (a metadata document URL); an installation takes no key.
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
    // A placeholder so the provider treats the client as confidential; the real check compares key hashes.
    client_secret: 'hashed',
    token_endpoint_auth_method: 'client_secret_basic',
    grant_types: ['client_credentials'],
    response_types: [],
    redirect_uris: [],
    client_kind: 'service',
  };
}

/** Rows hold no code or refresh token a client could present: the id is the value's SHA-256 and `jti` is dropped. */
const hashedModels = new Set(['AuthorizationCode', 'RefreshToken']);

/** `node-oidc-provider`'s adapter over `oidc_payloads`; the `Client` model reads the app's own client tables. */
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
    // Two requests with one client assertion can both pass the provider's lookup: only the first insert authenticates.
    if (this.name === 'ReplayDetection') {
      const [stored] = await baseDb.insert(oidcPayloadsTable).values(row).onConflictDoNothing().returning({ id: oidcPayloadsTable.id });
      if (!stored) throw new errors.InvalidClientAuth('client assertion tokens must only be used once');
      return;
    }
    // A save over an existing row leaves `consumedAt` alone: what was spent stays spent.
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

  /** Device authorization is not enabled, so no row ever carries a user code. */
  async findByUserCode(_userCode: string): Promise<AdapterPayload | undefined> {
    return undefined;
  }

  /**
   * Spends a code, refresh token or pushed request once, also when concurrent requests both pass the provider's check.
   * A replay revokes the grant with every token issued under it.
   */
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

  /** A grant the provider deletes also clears its tokens' cached verdicts in the guards. */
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

function toPayload(row: typeof oidcPayloadsTable.$inferSelect): AdapterPayload {
  return { ...row.payload, ...(row.consumedAt && { consumed: Math.floor(new Date(row.consumedAt).getTime() / 1000) }) };
}
