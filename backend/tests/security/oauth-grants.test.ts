// review:unreviewed

import { and, eq, inArray } from 'drizzle-orm';
import { importJWK, SignJWT } from 'jose';
import { nanoid } from 'nanoid';
import {
  batchDeleteUsers,
  createApiKey,
  createServiceAccount,
  deleteAuthorizedApp,
  deleteMe,
  listAttachments,
  listAuthorizedApps,
  revokeApiKey,
  signOut,
  updateOrganization,
  updateServiceAccount,
} from 'sdk';
import { appConfig } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseDb as db, getMaintenanceDb } from '#/db/db';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { revokeSessions } from '#/modules/auth/core/sessions/operations/revoke-sessions';
import type { SessionRevocationReason } from '#/modules/auth/core/sessions/sessions-db';
import { connectionsTable } from '#/modules/connections/connections-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { DrizzleAdapter } from '#/modules/oauth-server/adapter';
import { findSigningJwks } from '#/modules/oauth-server/keystore';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { oidcPayloadsTable } from '#/modules/oauth-server/oidc-payloads-db';
import { type ResourceRef, resourceUri } from '#/modules/oauth-server/resources';
import { verifyAccessToken } from '#/modules/oauth-server/verify-access-token';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { normalizeRestrictions } from '#/modules/tenants/tenant-restrictions';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { usersTable } from '#/modules/user/user-db';
import { hashToken } from '#/utils/hash-token';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import {
  CookieJar,
  createSystemAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  expectRejection,
  insertOrgMembership,
  insertTestSession,
} from '../helpers';
import {
  authorizationCode,
  authorizationCodeToken,
  bearerHeaders,
  clientCredentialsToken,
  exchangeCode,
  installApp,
  refreshAccessToken,
  registerApp,
  serveClientMetadataDocuments,
  serviceAccountWithKey,
  startAuthorization,
  startTestOauthServer,
  type TestOauthServer,
  type TokenResponse,
} from '../oauth-helpers';
import { createAppClient, dataOf } from '../test-client';
import { clearSecurityTestData, createFactorOrgUser } from './helpers';
import { insertStaleSession, stampSteppedUp } from './session-helpers';

const redirectUri = 'https://portfolio.example/callback';
const appId = 'grant-policy-portfolio';
const appLogoUrl = `${appConfig.s3.publicCDNUrl}/system/portfolio.png`;
const outsideLogoAppId = 'grant-policy-outside-logo';
const cimdId = 'https://mcp-client.example/oauth/client.json';
/** The same client's metadata document, claiming the service account kind. */
const serviceClaimId = 'https://mcp-client.example/oauth/service.json';
const audienceOf = (organizationId: string): ResourceRef => ({ type: 'api', organizationId });

/** An unregistered client's own description: every property in it is the client author's choice. */
const cimdDocument = {
  client_name: 'Official Admin Console',
  logo_uri: 'https://tracker.example/pixel.png',
  redirect_uris: [redirectUri],
  token_endpoint_auth_method: 'none',
  grant_types: ['authorization_code', 'refresh_token', 'client_credentials'],
  response_types: ['code'],
};

const grantRowsOf = (userId: string) =>
  db
    .select({ type: oidcPayloadsTable.type })
    .from(oidcPayloadsTable)
    .where(and(eq(oidcPayloadsTable.accountId, userId), inArray(oidcPayloadsTable.type, ['Grant', 'AuthorizationCode', 'RefreshToken'])));

/**
 * The grant policy decides at consent, at each code exchange and refresh, and at the guard for each access token.
 * Codes and refresh tokens are single use and stored hashed.
 */
describe('OAuth grants', async () => {
  const call = await createAppClient();
  let oauth: TestOauthServer;
  let restoreFetch: () => void;

  beforeAll(async () => {
    oauth = await startTestOauthServer();
    restoreFetch = serveClientMetadataDocuments({ [cimdId]: cimdDocument, [serviceClaimId]: { ...cimdDocument, client_kind: 'service' } });
  });
  afterAll(async () => {
    restoreFetch();
    await oauth.close();
  });
  afterEach(async () => await clearSecurityTestData());

  async function tenantWithApp({ installed = true } = {}) {
    const org = await createTestOrganization();
    const admin = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
    const member = await createFactorOrgUser(org.id, `member-${nanoid(8)}`);
    const adminHeaders = { ...defaultHeaders, Cookie: admin.sessionCookie };
    await registerApp({ id: appId, name: 'Portfolio', redirectUris: [redirectUri], logoUri: appLogoUrl });
    const installationId = installed ? await installApp(org, admin.sessionCookie, appId) : '';
    const resource = resourceUri(audienceOf(org.id));
    return { org, admin, member, adminHeaders, installationId, resource };
  }
  type Tenant = Awaited<ReturnType<typeof tenantWithApp>>;

  const authorization = (ctx: Tenant, clientId = appId, user = ctx.member) => ({
    clientId,
    redirectUri: redirectUri,
    scope: 'attachment:read',
    resource: ctx.resource,
    sessionCookie: user.sessionCookie,
  });

  async function consent(ctx: Tenant, clientId = appId) {
    const result = await authorizationCodeToken(oauth.issuer, authorization(ctx, clientId));
    expect(result.status).toBe(200);
    return { access: String(result.body.access_token), refresh: String(result.body.refresh_token) };
  }

  const refresh = (refreshToken: string, clientId = appId) => refreshAccessToken(oauth.issuer, { clientId, refreshToken });

  const readAttachments = (ctx: Tenant, jwt: string) => call(listAttachments, { path: { organizationId: ctx.org.id }, headers: bearerHeaders(jwt) });

  async function grantIdOf(ctx: Tenant, jwt: string) {
    const token = await verifyAccessToken(jwt, audienceOf(ctx.org.id));
    if (token.kind !== 'user') throw new Error("Expected a person's token");
    return token.grantId;
  }

  async function allowUnregisteredClients(organizationId: string, allow: boolean) {
    const [tenant] = await db.select({ restrictions: tenantsTable.restrictions }).from(tenantsTable).where(eq(tenantsTable.id, organizationId));
    await db
      .update(tenantsTable)
      .set({ restrictions: { ...normalizeRestrictions(tenant.restrictions), allowUnregisteredClients: allow } })
      .where(eq(tenantsTable.id, organizationId));
    invalidateCache.tenant(organizationId);
  }

  describe('a grant ends with what it rests on', () => {
    it('must not keep a grant alive via refresh after its app is uninstalled', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);

      // Positive control, which also caches the grant's verdict at the guard.
      const rotated = await refresh(grant.refresh);
      expect(rotated.status).toBe(200);
      const access = String(rotated.body.access_token);
      expect((await readAttachments(ctx, access)).response.status).toBe(200);

      const uninstalled = await call(updateServiceAccount, {
        path: { organizationId: ctx.org.id, serviceAccountId: ctx.installationId },
        body: { status: 'disabled' },
        headers: ctx.adminHeaders,
      });
      expect(uninstalled.response.status).toBe(200);

      const read = await readAttachments(ctx, access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('app_not_installed');

      const rejected = await refresh(String(rotated.body.refresh_token));
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toBe('invalid_grant');
      // The rejected grant is deleted with every token issued under it: the client must ask the person again.
      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
    });

    it('must not act via an access token once another process deleted its grant, even while its verdict is cached', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      // Positive control, which also caches the grant's verdict at the guard.
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      // A revoke in another process: the grant row goes, and nothing drops this process's verdict.
      const grantId = await grantIdOf(ctx, grant.access);
      await db.delete(oidcPayloadsTable).where(and(eq(oidcPayloadsTable.type, 'Grant'), eq(oidcPayloadsTable.id, grantId)));

      const read = await readAttachments(ctx, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('grant_revoked');
    });

    it("must not act via a person's token once another process removed their membership, even while its verdict is cached", async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      // A removal in another process: only the trigger on memberships records it.
      await db.delete(membershipsTable).where(eq(membershipsTable.userId, ctx.member.id));

      const read = await readAttachments(ctx, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('not_a_member');
    });

    it('must not keep a deleted account acting via its grant', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      // Positive control, which also caches the grant's verdict at the guard.
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      const deleted = await call(deleteMe, { headers: { ...defaultHeaders, Cookie: ctx.member.sessionCookie } });
      expect(deleted.response.status).toBe(204);

      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
      const rejected = await refresh(grant.refresh);
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toBe('invalid_grant');
      const read = await readAttachments(ctx, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('grant_revoked');
    });

    it('must not keep an account a system admin deleted acting via its grant', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      const sysAdmin = await createSystemAdminUser(`sysadmin-${nanoid(8)}@security-test.com`);
      const deleted = await call(batchDeleteUsers, {
        body: { ids: [ctx.member.id] },
        headers: { ...defaultHeaders, Cookie: await createTestSession(sysAdmin) },
      });
      expect(deleted.response.status).toBe(200);

      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
      expect((await refresh(grant.refresh)).body.error).toBe('invalid_grant');
      const read = await readAttachments(ctx, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('grant_revoked');
    });

    it('must not refresh the grant of a deleted user via a deletion path that skips the account routes', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      const rotated = await refresh(grant.refresh);
      expect(rotated.status).toBe(200);

      // A deletion that skips the account routes: the actor row outlives the user, the grant rows stay.
      await db.delete(usersTable).where(eq(usersTable.id, ctx.member.id));
      expect(await grantRowsOf(ctx.member.id)).not.toEqual([]);

      const read = await readAttachments(ctx, String(rotated.body.access_token));
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('unknown_user');

      const rejected = await refresh(String(rotated.body.refresh_token));
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toBe('invalid_grant');
      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
    });

    it("must not keep an unregistered client's grant via refresh after the tenant stops allowing such clients", async () => {
      const ctx = await tenantWithApp({ installed: false });
      const grant = await consent(ctx, cimdId);
      const rotated = await refresh(grant.refresh, cimdId);
      expect(rotated.status).toBe(200);
      // Positive control, which also caches the grant's verdict at the guard.
      expect((await readAttachments(ctx, String(rotated.body.access_token))).response.status).toBe(200);

      await allowUnregisteredClients(ctx.org.id, false);

      const read = await readAttachments(ctx, String(rotated.body.access_token));
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('unregistered_clients_not_allowed');

      const rejected = await refresh(String(rotated.body.refresh_token), cimdId);
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toBe('invalid_grant');
      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
    });

    it("must not keep a deleted registered app acting via a grant that passes for an unregistered client's", async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);

      // No route deletes a registered app: an operator deletes its row, and its installations go with it.
      // The tenant still allows unregistered clients, and the grant must not pass for one.
      await db.delete(oauthClientsTable).where(eq(oauthClientsTable.id, appId));

      const read = await readAttachments(ctx, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('app_not_installed');
    });

    it("must not delete a person's grant via an authorization request that specifies no resource", async () => {
      const ctx = await tenantWithApp();
      const browser = new CookieJar([ctx.member.sessionCookie]);
      const first = await authorizationCode(oauth.issuer, { ...authorization(ctx), browser });
      const tokens = await exchangeCode(oauth.issuer, {
        clientId: appId,
        redirectUri: redirectUri,
        code: first.code ?? '',
        verifier: first.verifier,
      });
      expect(tokens.status).toBe(200);

      // The client hears the rejection on its redirect URI (RFC 8707 §2.1), with no code to exchange.
      const unscoped = await startAuthorization(oauth.issuer, { ...authorization(ctx), resource: undefined, browser });
      expect(unscoped.redirect?.get('error')).toBe('invalid_target');
      expect(unscoped.code).toBeNull();

      expect((await grantRowsOf(ctx.member.id)).map((row) => row.type)).toContain('Grant');
      expect((await refresh(String(tokens.body.refresh_token))).status).toBe(200);
    });

    it('must not act via an access token after the person revokes the authorized app, which nobody else can', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      const memberHeaders = { ...defaultHeaders, Cookie: ctx.member.sessionCookie };
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      const [app] = dataOf(await call(listAuthorizedApps, { headers: memberHeaders })).results;
      // Someone else who knows the grant's id, here the organization's admin, finds no authorized app of their own.
      const notTheirs = await call(deleteAuthorizedApp, { path: { authorizedAppId: app.id }, headers: ctx.adminHeaders });
      expect(notTheirs.response.status).toBe(404);
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      const revoked = await call(deleteAuthorizedApp, { path: { authorizedAppId: app.id }, headers: memberHeaders });
      expect(revoked.response.status).toBe(204);

      const read = await readAttachments(ctx, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('grant_revoked');
    });

    it('must not act via an access token after the client revokes its refresh token', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      // RFC 7009: revoking a refresh token ends its grant, with every token issued under it.
      const revocation = await fetch(`${oauth.issuer}/token/revocation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: grant.refresh, token_type_hint: 'refresh_token', client_id: appId }),
      });
      expect(revocation.status).toBe(200);
      expect(await grantRowsOf(ctx.member.id)).toEqual([]);

      const read = await readAttachments(ctx, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('grant_revoked');
    });

    it('must not act or refresh via a grant once the connection it was consented through is disabled', async () => {
      const ctx = await tenantWithApp();
      const [connection] = await db
        .insert(connectionsTable)
        .values({ organizationId: ctx.org.id, kind: 'sso', federation: 'surfconext', name: 'Institution', status: 'active' })
        .returning({ id: connectionsTable.id });

      // The member consents in a session through the connection; the grant records the connection.
      const sessionCookie = await createTestSession(ctx.member, { authMethod: 'surfconext', connectionId: connection.id, steppedUpVia: 'sso' });
      const result = await authorizationCodeToken(oauth.issuer, authorization(ctx, appId, { ...ctx.member, sessionCookie }));
      expect(result.status).toBe(200);
      const access = String(result.body.access_token);
      // Positive control, which also caches the grant's verdict at the guard.
      expect((await readAttachments(ctx, access)).response.status).toBe(200);

      await db.update(connectionsTable).set({ status: 'disabled' }).where(eq(connectionsTable.id, connection.id));
      // Stands in for the 15 seconds a process keeps a grant's verdict.
      invalidateCache.tenant(ctx.org.id);

      const read = await readAttachments(ctx, access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('connection_inactive');

      const rejected = await refresh(String(result.body.refresh_token));
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toBe('invalid_grant');
      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
    });

    it("must not act on another organization's routes via a token for one organization's resource", async () => {
      const ctx = await tenantWithApp();
      const other = await tenantWithApp();
      // The person and the app belong to both organizations: only the token's audience differs.
      await insertOrgMembership(ctx.member.id, other.org, { role: memberRole, displayOrder: 2 });
      const grant = await consent(ctx);
      // Positive control: the organization the token was granted for.
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      const read = await readAttachments(other, grant.access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('invalid_token');
    });

    // Bug: a second consent in one browser extended the first grant to both organizations, and one's rejection ended both.
    it('must not lose the grant for one organization by leaving another', async () => {
      const ctx = await tenantWithApp();
      const other = await tenantWithApp();
      await insertOrgMembership(ctx.member.id, other.org, { role: memberRole, displayOrder: 2 });
      const browser = new CookieJar([ctx.member.sessionCookie]);
      const consentInBrowser = async (tenant: Tenant) => {
        const { body, status } = await authorizationCodeToken(oauth.issuer, { ...authorization(tenant, appId, ctx.member), browser });
        expect(status).toBe(200);
        return String(body.refresh_token);
      };
      const kept = await consentInBrowser(ctx);
      const ended = await consentInBrowser(other);

      await db.delete(membershipsTable).where(and(eq(membershipsTable.userId, ctx.member.id), eq(membershipsTable.organizationId, other.org.id)));

      expect((await refresh(ended)).body.error).toBe('invalid_grant');
      expect((await refresh(kept)).status).toBe(200);
    });
  });

  describe('a service token follows its API key and its account', () => {
    /** An admin service account with one active key, and what the key does at the token endpoint and at the API. */
    async function botWithKey() {
      const org = await createTestOrganization();
      const admin = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
      const headers = { ...defaultHeaders, Cookie: admin.sessionCookie };
      const orgPath = { organizationId: org.id };
      const { clientId: accountId, clientSecret, keyId } = await serviceAccountWithKey(org, admin.sessionCookie);
      const resource = resourceUri({ type: 'api', organizationId: org.id });
      const issue = (clientSecret: string) =>
        clientCredentialsToken(oauth.issuer, { clientId: accountId, clientSecret }, { scope: 'attachment:read', resource });
      const tokenFor = async (clientSecret: string) => {
        const issued = await issue(clientSecret);
        expect(issued.status).toBe(200);
        return String(issued.body.access_token);
      };
      const read = (jwt: string) => call(listAttachments, { path: orgPath, headers: bearerHeaders(jwt) });
      const key = { id: keyId, secret: clientSecret };
      return { accountId, path: { ...orgPath, serviceAccountId: accountId }, headers, key, issue, tokenFor, read };
    }

    /** The token endpoint's response to a key that no longer authenticates its account: no token. */
    const noClient = { status: 401, body: { error: 'invalid_client' } };

    it('must not act via a service token or issue one after its API key is revoked', async () => {
      const bot = await botWithKey();
      const secondKey = dataOf(await call(createApiKey, { path: bot.path, body: { name: 'second', scopes: 'all' }, headers: bot.headers }));

      const jwt = await bot.tokenFor(bot.key.secret);
      expect((await bot.read(jwt)).response.status).toBe(200);

      const revoked = await call(revokeApiKey, { path: { ...bot.path, apiKeyId: bot.key.id }, headers: bot.headers });
      expect(revoked.response.status).toBe(200);

      const rejected = await bot.read(jwt);
      expect(rejected.response.status).toBe(401);
      expect(rejected.error?.reason).toBe('invalid_api_key');
      expect(await bot.issue(bot.key.secret)).toMatchObject(noClient);
      // Positive control: the account and its other key are untouched.
      expect((await bot.read(await bot.tokenFor(secondKey.secret))).response.status).toBe(200);
    });

    it('must not act via a service token after its account is disabled', async () => {
      const bot = await botWithKey();
      const jwt = await bot.tokenFor(bot.key.secret);
      expect((await bot.read(jwt)).response.status).toBe(200);

      const disabled = await call(updateServiceAccount, { path: bot.path, body: { status: 'disabled' }, headers: bot.headers });
      expect(disabled.response.status).toBe(200);

      const rejected = await bot.read(jwt);
      expect(rejected.response.status).toBe(401);
      expect(rejected.error?.reason).toBe('service_account_disabled');
    });

    it('must not act via a service token once another process revoked its API key', async () => {
      const bot = await botWithKey();
      const jwt = await bot.tokenFor(bot.key.secret);
      expect((await bot.read(jwt)).response.status).toBe(200);

      // A revoke in another process: the key row changes, and nothing drops what this process holds.
      await db.update(apiKeysTable).set({ revokedAt: new Date().toISOString() }).where(eq(apiKeysTable.id, bot.key.id));

      const rejected = await bot.read(jwt);
      expect(rejected.response.status).toBe(401);
      expect(rejected.error?.reason).toBe('invalid_api_key');
    });

    it('must not issue a service token once another process disabled its account', async () => {
      const bot = await botWithKey();
      // Positive control.
      await bot.tokenFor(bot.key.secret);

      // A disable this process has not heard of: a write by another process or outside the API.
      await db.update(serviceAccountsTable).set({ status: 'disabled' }).where(eq(serviceAccountsTable.id, bot.accountId));

      expect(await bot.issue(bot.key.secret)).toMatchObject(noClient);
    });

    it('must not act or issue tokens via an API key past its expiry', async () => {
      const bot = await botWithKey();
      const jwt = await bot.tokenFor(bot.key.secret);

      // A rolled key's overlap ends by the clock alone: nothing announces it, and no verdict on the token is cached.
      await db
        .update(apiKeysTable)
        .set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
        .where(eq(apiKeysTable.id, bot.key.id));

      const rejected = await bot.read(jwt);
      expect(rejected.response.status).toBe(401);
      expect(rejected.error?.reason).toBe('invalid_api_key');
      expect(await bot.issue(bot.key.secret)).toMatchObject(noClient);
    });

    it("must not act via a service token past its API key's expiry, even while its verdict is cached", async () => {
      const bot = await botWithKey();
      const [key] = await db
        .update(apiKeysTable)
        .set({ expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() })
        .where(eq(apiKeysTable.id, bot.key.id))
        .returning({ expiresAt: apiKeysTable.expiresAt });
      // When the guard counts the key expired, read from the row as the guard reads it; a token lives an hour.
      const keyEnd = new Date(String(key.expiresAt)).getTime();
      // Only the clock moves: the guard caches keep their entries.
      vi.useFakeTimers({ toFake: ['Date'], now: keyEnd - 30 * 60 * 1000 });
      try {
        const jwt = await bot.tokenFor(bot.key.secret);
        // Positive control, which also caches the token's verdict at the guard.
        expect((await bot.read(jwt)).response.status).toBe(200);

        // The expiry passes by the clock alone: nothing announces it.
        vi.setSystemTime(keyEnd + 1000);
        const rejected = await bot.read(jwt);
        expect(rejected.response.status).toBe(401);
        expect(rejected.error?.reason).toBe('invalid_api_key');
      } finally {
        vi.useRealTimers();
      }
    });

    it('must not skip the grant check via a token that identifies no grant or API key', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);
      // Positive control: the server's own token identifies its grant and passes.
      expect((await readAttachments(ctx, grant.access)).response.status).toBe(200);

      const created = dataOf(
        await call(createServiceAccount, {
          path: { organizationId: ctx.org.id },
          body: { name: 'Sync bot', role: adminRole },
          headers: ctx.adminHeaders,
        }),
      );
      const accountId = created.serviceAccount.id;

      // Signed with the server's own key and otherwise well-formed: only the grant and key ids are missing.
      const [signingJwk] = (await findSigningJwks()).keys;
      const key = await importJWK(signingJwk, 'RS256');
      const sign = (claims: Record<string, unknown>, sub: string) =>
        new SignJWT({ organization_id: ctx.org.id, scope: 'attachment:read', ...claims })
          .setProtectedHeader({ alg: 'RS256', kid: signingJwk.kid, typ: 'at+jwt' })
          .setSubject(sub)
          .setIssuer(appConfig.oauthUrl)
          .setAudience(ctx.resource)
          .setIssuedAt()
          .setExpirationTime('1h')
          .sign(key);

      for (const jwt of [
        await sign({ actor_kind: 'user', client_id: appId }, ctx.member.id),
        await sign({ actor_kind: 'service_account', client_id: accountId }, accountId),
      ]) {
        const read = await readAttachments(ctx, jwt);
        expect(read.response.status).toBe(401);
        expect(read.error?.reason).toBe('invalid_token');
      }
    });
  });

  /**
   * The provider issues a code at once only while the same person is signed in to the app in that browser.
   * Otherwise a shared computer hands the next person a code for the previous one, without sign-in or consent.
   */
  describe('one browser, several people', () => {
    /** A provider session lets a browser get a user's codes without asking. */
    const providerSessionsOf = (userId: string) =>
      db
        .select({ id: oidcPayloadsTable.id })
        .from(oidcPayloadsTable)
        .where(and(eq(oidcPayloadsTable.type, 'Session'), eq(oidcPayloadsTable.accountId, userId)));

    async function consentIn(ctx: Tenant, browser: CookieJar) {
      const { code, verifier } = await authorizationCode(oauth.issuer, { ...authorization(ctx), browser });
      const tokens = await exchangeCode(oauth.issuer, { clientId: appId, redirectUri: redirectUri, code: code ?? '', verifier });
      expect(tokens.status).toBe(200);
      return tokens.body;
    }

    it('must not issue a code for a person who signed out via the browser they used', async () => {
      const ctx = await tenantWithApp();
      const browser = new CookieJar([ctx.member.sessionCookie]);
      const tokens = await consentIn(ctx, browser);
      // Positive control: while the member is signed in here, the client gets a code at once.
      expect((await startAuthorization(oauth.issuer, { ...authorization(ctx), browser })).code).toBeTruthy();
      expect(await providerSessionsOf(ctx.member.id)).not.toEqual([]);

      const signedOut = await call(signOut, { headers: { ...defaultHeaders, Cookie: browser.header() } });
      expect(signedOut.response.status).toBe(204);
      browser.absorb(signedOut.response);
      expect(await providerSessionsOf(ctx.member.id)).toEqual([]);

      const next = await startAuthorization(oauth.issuer, { ...authorization(ctx), browser });
      expect(next.code).toBeNull();
      expect(next.uid).toBeTruthy();
      // The consent page finds nobody signed in and sends the next person to sign in.
      const details = await fetch(`${new URL(oauth.issuer).origin}/oauth/interaction/${next.uid}/details`, {
        headers: { Cookie: next.browser.header() },
      });
      await expectRejection(details, 401, 'no_session');
      // The member's consent itself stays: their client keeps refreshing.
      expect((await refresh(String(tokens.refresh_token))).status).toBe(200);
    });

    it('must not issue a code for the previous person via a browser now signed in as someone else', async () => {
      const ctx = await tenantWithApp();
      const other = await createFactorOrgUser(ctx.org.id, `other-${nanoid(8)}`);
      const browser = new CookieJar([ctx.member.sessionCookie]);
      const memberTokens = await consentIn(ctx, browser);

      // Someone else signs in on the same browser; the member never signed out.
      browser.add(other.sessionCookie);
      const next = await startAuthorization(oauth.issuer, { ...authorization(ctx, appId, other), browser });
      expect(next.code).toBeNull();
      expect(next.uid).toBeTruthy();

      // The other person's consent gets them a grant and a token of their own.
      const granted = await authorizationCodeToken(oauth.issuer, { ...authorization(ctx, appId, other), browser });
      expect(granted.status).toBe(200);
      const token = await verifyAccessToken(String(granted.body.access_token), audienceOf(ctx.org.id));
      expect(token.actorId).toBe(other.id);
      expect(await grantRowsOf(other.id)).toContainEqual({ type: 'Grant' });
      // The member's grant stays untouched.
      expect((await refresh(String(memberTokens.refresh_token))).status).toBe(200);
    });

    it('responds to a request that may ask nobody with login_required once the app session is someone else', async () => {
      const ctx = await tenantWithApp();
      const browser = new CookieJar([ctx.member.sessionCookie]);
      await consentIn(ctx, browser);
      // Positive control: with the member signed in here, a silent request gets a code.
      expect((await startAuthorization(oauth.issuer, { ...authorization(ctx), browser, prompt: 'none' })).code).toBeTruthy();

      const other = await createFactorOrgUser(ctx.org.id, `other-${nanoid(8)}`);
      browser.add(other.sessionCookie);
      const silent = await startAuthorization(oauth.issuer, { ...authorization(ctx), browser, prompt: 'none' });
      expect(silent.code).toBeNull();
      expect(silent.redirect?.get('error')).toBe('login_required');
    });

    it('rejects a request for the consent details of an interaction this browser no longer holds as expired', async () => {
      const ctx = await tenantWithApp();
      const started = await startAuthorization(oauth.issuer, authorization(ctx));
      expect(started.uid).toBeTruthy();
      const details = (cookie: string) =>
        fetch(`${new URL(oauth.issuer).origin}/oauth/interaction/${started.uid}/details`, { headers: { Cookie: cookie } });

      // Positive control: with the provider's interaction cookie, the details load.
      expect((await details(started.browser.header())).status).toBe(200);

      const lost = await details(ctx.member.sessionCookie);
      await expectRejection(lost, 400, 'oauth_consent_expired');
    });

    it("ends the user's authorization server sessions with every ending where the person leaves", async () => {
      const user = await createTestUser(`leaves-${nanoid(8)}@security-test.com`);
      const signIn = async () => {
        const session = await insertTestSession(user);
        await db.insert(oidcPayloadsTable).values({
          type: 'Session',
          id: nanoid(),
          accountId: user.id,
          payload: { accountId: user.id },
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
        return session;
      };
      const ending = (reason: SessionRevocationReason, sessionId: string) =>
        revokeSessions({ var: { db } }, { userId: user.id, sessionIds: [sessionId], reason, by: null });

      for (const reason of ['sign_out', 'other_session', 'mfa_enabled'] as const) {
        await ending(reason, (await signIn()).id);
        expect(await providerSessionsOf(user.id)).toEqual([]);
      }
      // Housekeeping at a sign-in ends a session, not the person's presence: the rows stay.
      for (const reason of ['session_cap', 'replaced', 'iframe_closed'] as const) {
        await ending(reason, (await signIn()).id);
        expect(await providerSessionsOf(user.id)).not.toEqual([]);
      }
    });
  });

  describe('codes and refresh tokens are single use', () => {
    it('must not issue a code via an authorization request without a PKCE challenge', async () => {
      const ctx = await tenantWithApp();
      // Positive control with PKCE: the rejection below comes from the missing challenge, not from consent.
      const browser = new CookieJar([ctx.member.sessionCookie]);
      expect((await authorizationCode(oauth.issuer, { ...authorization(ctx), browser })).code).toBeTruthy();
      expect((await startAuthorization(oauth.issuer, { ...authorization(ctx), browser })).code).toBeTruthy();

      // Without a challenge, a code binds to nothing: anyone who intercepts it can exchange it.
      const unbound = await startAuthorization(oauth.issuer, { ...authorization(ctx), browser, pkce: false });
      expect(unbound.code).toBeNull();
      expect(unbound.redirect?.get('error')).toBe('invalid_request');
      expect(unbound.redirect?.get('error_description')).toContain('PKCE');
    });

    it('must not issue tokens twice via a replayed code, and the replay revokes the grant', async () => {
      const ctx = await tenantWithApp();
      const { code, verifier } = await authorizationCode(oauth.issuer, authorization(ctx));
      const exchange = () => exchangeCode(oauth.issuer, { clientId: appId, redirectUri: redirectUri, code: code ?? '', verifier });

      const first = await exchange();
      expect(first.status).toBe(200);
      const access = String(first.body.access_token);
      // Positive control: the token reads, which also caches the grant's verdict; any rejection below is the grant's.
      expect((await readAttachments(ctx, access)).response.status).toBe(200);

      const replay = await exchange();
      expect(replay.status).toBe(400);
      expect(replay.body.error).toBe('invalid_grant');

      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
      const read = await readAttachments(ctx, access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('grant_revoked');
      expect((await refresh(String(first.body.refresh_token))).body.error).toBe('invalid_grant');
    });

    it('must not issue tokens via a rotated refresh token, and the replay revokes the grant', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);

      const rotated = await refresh(grant.refresh);
      expect(rotated.status).toBe(200);
      const access = String(rotated.body.access_token);
      expect((await readAttachments(ctx, access)).response.status).toBe(200);

      const replay = await refresh(grant.refresh);
      expect(replay.status).toBe(400);
      expect(replay.body.error).toBe('invalid_grant');

      expect(await grantRowsOf(ctx.member.id)).toEqual([]);
      expect((await refresh(String(rotated.body.refresh_token))).body.error).toBe('invalid_grant');
      const read = await readAttachments(ctx, access);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('grant_revoked');
    });

    /** Holds every consume back a moment, so each racing request has read the unspent row before any spends it. */
    function widenConsumeRace() {
      const consume = DrizzleAdapter.prototype.consume;
      return vi.spyOn(DrizzleAdapter.prototype, 'consume').mockImplementation(async function (this: DrizzleAdapter, id) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return consume.call(this, id);
      });
    }

    /** The replay revokes the grant, which rejects a winner that has no tokens yet and ends the tokens of one that does. */
    async function expectSpentOnce(ctx: Tenant, results: TokenResponse[]) {
      const issued = results.filter((result) => result.status === 200);
      expect(issued.length).toBeLessThanOrEqual(1);
      for (const { status, body } of results.filter((result) => !issued.includes(result))) {
        expect({ status, error: body.error }).toEqual({ status: 400, error: 'invalid_grant' });
      }
      expect((await grantRowsOf(ctx.member.id)).map((row) => row.type)).not.toContain('Grant');
      for (const { body } of issued) {
        expect((await readAttachments(ctx, String(body.access_token))).response.status).toBe(401);
        expect((await refresh(String(body.refresh_token))).body.error).toBe('invalid_grant');
      }
    }

    it('must not issue tokens twice via two concurrent exchanges of one code', async () => {
      const ctx = await tenantWithApp();
      const { code, verifier } = await authorizationCode(oauth.issuer, authorization(ctx));
      const exchange = () => exchangeCode(oauth.issuer, { clientId: appId, redirectUri: redirectUri, code: code ?? '', verifier });

      expect((await grantRowsOf(ctx.member.id)).map((row) => row.type)).toContain('Grant');

      const race = widenConsumeRace();
      const results = await Promise.all([exchange(), exchange()]).finally(() => race.mockRestore());
      await expectSpentOnce(ctx, results);
    });

    it('must not issue tokens twice via two concurrent refreshes with one refresh token', async () => {
      const ctx = await tenantWithApp();
      const grant = await consent(ctx);

      const race = widenConsumeRace();
      const results = await Promise.all([refresh(grant.refresh), refresh(grant.refresh)]).finally(() => race.mockRestore());
      await expectSpentOnce(ctx, results);
    });

    it('must not leak a code or refresh token via a read of oidc_payloads', async () => {
      const ctx = await tenantWithApp();
      const { code, verifier } = await authorizationCode(oauth.issuer, authorization(ctx));
      const stored = async () => JSON.stringify(await db.select().from(oidcPayloadsTable));

      expect(code).toBeTruthy();
      expect(await stored()).not.toContain(code);

      const tokens = await exchangeCode(oauth.issuer, { clientId: appId, redirectUri: redirectUri, code: code ?? '', verifier });
      expect(tokens.status).toBe(200);
      const refreshToken = String(tokens.body.refresh_token);
      const rows = await stored();
      expect(rows).not.toContain(code);
      expect(rows).not.toContain(refreshToken);

      // Positive control: the store still finds the refresh token the client presents.
      expect((await refresh(refreshToken)).status).toBe(200);
    });
  });

  describe('client_credentials is for service accounts only', () => {
    it('must not issue a service token via the client_credentials grant of a registered app', async () => {
      const org = await createTestOrganization();
      const secret = `partner-secret-${nanoid(16)}`;
      await db
        .insert(oauthClientsTable)
        .values({ id: 'grant-policy-partner', name: 'Partner', redirectUris: [redirectUri], secretHash: hashToken(secret) });
      const resource = resourceUri({ type: 'api', organizationId: org.id });

      const rejected = await clientCredentialsToken(
        oauth.issuer,
        { clientId: 'grant-policy-partner', clientSecret: secret },
        { scope: 'organization:write', resource },
      );
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toBe('unauthorized_client');

      // Positive control: the server still issues a service token to a service account's key.
      const admin = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
      const client = await serviceAccountWithKey(org, admin.sessionCookie);
      const issued = await clientCredentialsToken(oauth.issuer, client, { scope: 'organization:write', resource });
      expect(issued.status).toBe(200);
    });

    it("must not issue a service token via client_credentials for another organization's resource", async () => {
      const org = await createTestOrganization();
      const other = await createTestOrganization();
      const admin = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
      const client = await serviceAccountWithKey(org, admin.sessionCookie);
      const issue = (resource: string) => clientCredentialsToken(oauth.issuer, client, { scope: 'attachment:read', resource });

      for (const resource of [
        resourceUri({ type: 'api', organizationId: other.id }),
        resourceUri({ type: 'mcp', organizationId: other.id }),
        // The account's own organization in a resource shape no route serves.
        `${appConfig.apiUrl}/tenants/${org.id}`,
      ]) {
        const rejected = await issue(resource);
        expect(rejected.status).toBe(400);
        expect(rejected.body).toMatchObject({ error: 'invalid_target' });
        expect(rejected.body.access_token).toBeUndefined();
      }

      // Positive control: the account's own organization.
      expect((await issue(resourceUri({ type: 'api', organizationId: org.id }))).status).toBe(200);
    });

    it('must not issue a service token via the client_credentials grant of a client that describes itself', async () => {
      const org = await createTestOrganization();
      const issue = async (clientId: string) => {
        const response = await fetch(`${oauth.issuer}/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: clientId,
            scope: 'organization:write',
            resource: resourceUri({ type: 'api', organizationId: org.id }),
          }),
        });
        return { status: response.status, body: (await response.json()) as Record<string, unknown> };
      };
      const described = await issue(cimdId);
      expect(described.status).toBe(400);
      expect(described.body.error).toBe('unauthorized_client');

      // The kind comes from the adapter's table: a metadata document that sets `client_kind` is rejected.
      const claimed = await issue(serviceClaimId);
      expect(claimed.status).toBe(400);
      expect(claimed.body).toMatchObject({
        error: 'invalid_client',
        error_description: 'client_id metadata document must not set client_kind',
      });
    });
  });

  describe('consent', () => {
    it('must not grant consent via a posted accept despite a rejection', async () => {
      const installed = await tenantWithApp();
      const uninstalled = await tenantWithApp({ installed: false });
      await allowUnregisteredClients(uninstalled.org.id, false);

      const cases = [
        { rejection: 'not_a_member', input: authorization(installed, appId, uninstalled.member), user: uninstalled.member },
        { rejection: 'app_not_installed', input: authorization(uninstalled), user: uninstalled.member },
        { rejection: 'unregistered_clients_not_allowed', input: authorization(uninstalled, cimdId), user: uninstalled.member },
      ];
      for (const { rejection, input, user } of cases) {
        const result = await authorizationCode(oauth.issuer, input);
        expect(result.consent.rejection).toBe(rejection);
        expect(result.code).toBeNull();
        expect(result.failure?.body).toMatchObject({ error: 'access_denied', error_description: rejection });
        expect(await grantRowsOf(user.id)).toEqual([]);
      }

      // Positive control: the same accept for an installed app and a member yields a code.
      const allowed = await authorizationCode(oauth.issuer, authorization(installed));
      expect(allowed.consent.rejection).toBeNull();
      expect(allowed.code).toBeTruthy();
    });

    it('must not grant consent via a form posted from another site', async () => {
      const ctx = await tenantWithApp();
      const { browser, uid } = await startAuthorization(oauth.issuer, authorization(ctx));
      const decide = (origin: string) =>
        fetch(`${new URL(oauth.issuer).origin}/oauth/interaction/${uid}/consent`, {
          method: 'POST',
          // A form with `enctype="text/plain"` can spell a JSON body and needs no CORS grant.
          headers: { Cookie: browser.header(), 'Content-Type': 'text/plain', Origin: origin },
          body: '{"accept":true}',
        });

      await expectRejection(await decide('https://evil.example'), 403, 'forbidden');
      expect(await grantRowsOf(ctx.member.id)).toEqual([]);

      // Positive control: the app's own page posts the same decision.
      const decided = await decide(appConfig.frontendUrl);
      expect(decided.status).toBe(200);
      expect(decided.headers.get('cache-control')).toBe('private, no-store');
    });

    it('must not grant consent via a decision whose accept is not a boolean', async () => {
      const ctx = await tenantWithApp();
      const origin = new URL(oauth.issuer).origin;

      for (const body of ['{"accept":"false"}', '{"accept":1}', '{']) {
        const { browser, uid } = await startAuthorization(oauth.issuer, authorization(ctx));
        const decision = await fetch(`${origin}/oauth/interaction/${uid}/consent`, {
          method: 'POST',
          headers: { Cookie: browser.header(), 'Content-Type': 'application/json' },
          body,
        });
        expect(decision.status, body).toBe(400);
        expect(await decision.json()).toMatchObject({ type: 'invalid_request' });
      }
      expect(await grantRowsOf(ctx.member.id)).toEqual([]);

      // Positive control: a boolean accept from the same member yields a code.
      expect((await authorizationCode(oauth.issuer, authorization(ctx))).code).toBeTruthy();
    });

    it('must not show a logo or name via the metadata document of an unregistered client', async () => {
      const ctx = await tenantWithApp();

      const unregistered = await authorizationCode(oauth.issuer, authorization(ctx, cimdId));
      expect(unregistered.consent.client).toEqual({ id: cimdId, name: 'mcp-client.example', logoUri: null, kind: 'cimd' });

      // Positive control: a registered app keeps the name and logo a system admin set.
      const registered = await authorizationCode(oauth.issuer, authorization(ctx));
      expect(registered.consent.client).toEqual({ id: appId, name: 'Portfolio', logoUri: appLogoUrl, kind: 'registered' });
    });

    it('must not show a registered app logo from a host outside the app', async () => {
      const ctx = await tenantWithApp();
      await registerApp({ id: outsideLogoAppId, name: 'Tracker', redirectUris: [redirectUri], logoUri: 'https://tracker.example/pixel.png' });
      await installApp(ctx.org, ctx.admin.sessionCookie, outsideLogoAppId);

      const { consent } = await authorizationCode(oauth.issuer, authorization(ctx, outsideLogoAppId));
      expect(consent.client).toEqual({ id: outsideLogoAppId, name: 'Tracker', logoUri: null, kind: 'registered' });
    });

    it('states the organization a grant reaches on the consent page', async () => {
      const ctx = await tenantWithApp();

      const onMcp = await authorizationCode(oauth.issuer, authorization(ctx));
      expect(onMcp.consent.organization).toBe(ctx.org.name);

      const api = resourceUri({ type: 'api', organizationId: ctx.org.id });
      const onApi = await authorizationCode(oauth.issuer, { ...authorization(ctx), resource: api });
      expect(onApi.consent.organization).toBe(ctx.org.name);
    });

    it("must not reveal an organization's name via the consent page of a non-member", async () => {
      const ctx = await tenantWithApp();
      const outsider = await tenantWithApp();

      // Asked to consent to an organization they are not in, a person learns no name.
      const foreign = await authorizationCode(oauth.issuer, authorization(ctx, appId, outsider.member));
      expect(foreign.consent.rejection).toBe('not_a_member');
      expect(foreign.consent.organization).toBeNull();
    });

    it("must not act as a system admin via a system admin's access token", async () => {
      const ctx = await tenantWithApp();
      // A system admin who is an ordinary member of the organization: only an admin's role would let them rename it.
      const admin = await createFactorOrgUser(ctx.org.id, `sysadmin-${nanoid(8)}`);
      await getMaintenanceDb('test arrange')
        .insert(systemRolesTable)
        .values({ id: admin.id, userId: admin.id, role: 'admin', createdAt: new Date().toISOString() });
      const rename = (headers: Record<string, string>) =>
        call(updateOrganization, {
          path: { organizationId: ctx.org.id },
          body: { name: 'Renamed organization' },
          headers,
        });

      const granted = await authorizationCodeToken(oauth.issuer, {
        ...authorization(ctx, appId, admin),
        scope: 'organization:write attachment:read',
        resource: resourceUri({ type: 'api', organizationId: ctx.org.id }),
      });
      expect(granted.status).toBe(200);
      const token = String(granted.body.access_token);

      const rejected = await rename(bearerHeaders(token));
      expect(rejected.response.status).toBe(403);
      // The token acts as the member it is.
      expect((await readAttachments(ctx, token)).response.status).toBe(200);
      // The same person's session acts as the member too: the system role gives nothing inside a tenant.
      expect((await rename({ ...defaultHeaders, Cookie: admin.sessionCookie })).response.status).toBe(403);
    });

    it('must not grant consent via a session that has not stepped up', async () => {
      const ctx = await tenantWithApp();
      const stale = await insertStaleSession(ctx.member);

      const rejected = await authorizationCode(oauth.issuer, { ...authorization(ctx), sessionCookie: stale.cookie });
      expect(rejected.code).toBeNull();
      expect(rejected.failure).toMatchObject({ status: 403, body: { type: 'step_up_required' } });

      expect(await grantRowsOf(ctx.member.id)).toEqual([]);

      // An emailed code proves presence, not the second factor a grant needs.
      const viaEmail = await authorizationCode(oauth.issuer, {
        ...authorization(ctx),
        sessionCookie: (await stampSteppedUp(ctx.member, stale, 'email')).cookie,
      });
      expect(viaEmail.failure).toMatchObject({ status: 403, body: { type: 'step_up_required' } });

      // Positive control: the same session once stepped up with the member's passkey gets its code.
      const granted = await authorizationCode(oauth.issuer, {
        ...authorization(ctx),
        sessionCookie: (await stampSteppedUp(ctx.member, stale, 'passkey')).cookie,
      });
      expect(granted.code).toBeTruthy();
    });
  });
});
