// review:unreviewed

import { eq } from 'drizzle-orm';
import { decodeJwt } from 'jose';
import { nanoid } from 'nanoid';
import { deleteAuthorizedApp, listAttachments, listAuthorizedApps, updateOrganization } from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { oidcPayloadsTable } from '#/modules/oauth-server/oidc-payloads-db';
import { resourceMetadataUrl, resourceUri } from '#/modules/oauth-server/resources';
import { verifyAccessToken } from '#/modules/oauth-server/verify-access-token';
import { adminRole, defaultHeaders } from './fixtures';
import { createTestOrganization, insertTestSession } from './helpers';
import {
  authorizationCodeToken,
  bearerHeaders,
  clientCredentialsToken,
  serveClientMetadataDocuments,
  serviceAccountWithKey,
  startAuthorization,
  startTestOauthServer,
  type TestOauthServer,
} from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser } from './security/helpers';
import { createAppClient, dataOf } from './test-client';

describe('OAuth authorization server', async () => {
  const call = await createAppClient();
  let oauth: TestOauthServer;

  beforeAll(async () => {
    oauth = await startTestOauthServer();
  });

  afterAll(async () => await oauth.close());

  afterEach(async () => await clearSecurityTestData());

  async function orgWithAdmin() {
    const org = await createTestOrganization();
    const user = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
    return { org, user, headers: { ...defaultHeaders, Cookie: user.sessionCookie } };
  }

  async function serviceAccountClient() {
    const ctx = await orgWithAdmin();
    return { ...ctx, ...(await serviceAccountWithKey(ctx.org, ctx.user.sessionCookie)) };
  }

  const clientCredentials = (client: { clientId: string; clientSecret: string }, params: Record<string, string>) =>
    clientCredentialsToken(oauth.issuer, client, params);

  it('publishes discovery metadata with the configured issuer and JWKS', async () => {
    const response = await fetch(`${oauth.issuer}/.well-known/oauth-authorization-server`);
    expect(response.status).toBe(200);
    const metadata = (await response.json()) as Record<string, unknown>;
    expect(metadata.grant_types_supported).toEqual(expect.arrayContaining(['authorization_code', 'refresh_token', 'client_credentials']));
    expect(metadata.code_challenge_methods_supported).toEqual(['S256']);
    expect(metadata.client_id_metadata_document_supported).toBe(true);
    // A DPoP-bound token would pass a guard as a bearer token, with no proof checked.
    expect(metadata.dpop_signing_alg_values_supported).toBeUndefined();

    const jwks = await fetch(`${oauth.issuer}/jwks`).then((r) => r.json() as Promise<{ keys: { kid: string; d?: string }[] }>);
    expect(jwks.keys.length).toBeGreaterThanOrEqual(2);
    expect(jwks.keys.every((key) => !key.d)).toBe(true);
  });

  it('issues a client_credentials token to a service account, bound to an organization resource', async () => {
    const client = await serviceAccountClient();
    const resource = resourceUri({ type: 'api', organizationId: client.org.id });
    const { status, body } = await clientCredentials(client, { scope: 'attachment:read', resource });
    expect(status).toBe(200);
    expect(body.token_type).toBe('Bearer');

    const token = await verifyAccessToken(String(body.access_token), { type: 'api', organizationId: client.org.id });
    expect(token).toMatchObject({ kind: 'service_account', actorId: client.clientId, organizationId: client.org.id, scopes: ['attachment:read'] });

    // Scheme, host and organization id in capitals name the same resource; the token carries the audience the guards build.
    const shouted = `${appConfig.apiUrl.replace(/^[^/]+\/\/[^/]+/, (origin) => origin.toUpperCase())}/organizations/${client.org.id.toUpperCase()}`;
    const capitals = await clientCredentials(client, { scope: 'attachment:read', resource: shouted });
    expect(capitals.status).toBe(200);
    await expect(verifyAccessToken(String(capitals.body.access_token), { type: 'api', organizationId: client.org.id })).resolves.toMatchObject({
      kind: 'service_account',
    });
  });

  it('rejects a wrong client secret and a resource outside this deployment', async () => {
    const client = await serviceAccountClient();
    const resource = resourceUri({ type: 'api', organizationId: client.org.id });

    const wrongSecret = await clientCredentials({ ...client, clientSecret: `${client.clientSecret}x` }, { resource });
    expect(wrongSecret.status).toBe(401);
    expect(wrongSecret.body.error).toBe('invalid_client');

    const foreign = await clientCredentials(client, { resource: 'https://elsewhere.example/t/x' });
    expect(foreign.status).toBe(400);
    expect(foreign.body.error).toBe('invalid_target');
  });

  it('authenticates the token at the API as the service account, masked by the token scopes', async () => {
    const client = await serviceAccountClient();
    const resource = resourceUri({ type: 'api', organizationId: client.org.id });
    const { body } = await clientCredentials(client, { scope: 'attachment:read', resource });
    const jwt = String(body.access_token);

    const read = await call(listAttachments, { path: { organizationId: client.org.id }, headers: bearerHeaders(jwt) });
    expect(read.response.status).toBe(200);

    // The account is an admin, the token only carries attachment:read: the route's organization scope rejects it.
    const write = await call(updateOrganization, {
      path: { organizationId: client.org.id },
      body: { name: 'Should not happen' },
      headers: bearerHeaders(jwt),
    });
    expect({ status: write.response.status, error: write.error }).toMatchObject({ status: 403, error: { reason: 'insufficient_scope' } });
    // The client asks for the missing scope the challenge lists; an API key gets none.
    const metadata = resourceMetadataUrl({ type: 'api', organizationId: client.org.id });
    expect(write.response.headers.get('www-authenticate')).toBe(
      `Bearer error="insufficient_scope", resource_metadata="${metadata}", scope="organization:write"`,
    );

    const otherOrganization = await call(listAttachments, { path: { organizationId: generateId() }, headers: bearerHeaders(jwt) });
    expect(otherOrganization.response.status).toBe(401);
  });

  it('responds with 503 and a wait, never invalid_token, while the signing keys cannot be read', async () => {
    const client = await serviceAccountClient();
    const path = { organizationId: client.org.id };
    const { body } = await clientCredentials(client, { scope: 'attachment:read', resource: resourceUri({ type: 'api', ...path }) });
    const read = () => call(listAttachments, { path, headers: bearerHeaders(String(body.access_token)) });

    // Past the lifetime of the cached signing keys, the read that renews them finds no database.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60 * 1000);
    const select = vi.spyOn(db, 'select').mockImplementationOnce(() => {
      throw new Error('Connection terminated unexpectedly');
    });
    const outage = await read().finally(() => {
      clock.mockRestore();
      select.mockRestore();
    });
    expect({ status: outage.response.status, error: outage.error }).toMatchObject({ status: 503, error: { type: 'service_unavailable' } });
    expect(outage.response.headers.get('retry-after')).toBeTruthy();
    expect(outage.response.headers.get('www-authenticate')).toBeNull();

    expect((await read()).response.status).toBe(200);
  });

  it('gives every machine 401 at the API a challenge that points to the organization metadata (RFC 9728 §5.1)', async () => {
    const client = await serviceAccountClient();
    const { body } = await clientCredentials(client, {
      scope: 'attachment:read',
      resource: resourceUri({ type: 'api', organizationId: client.org.id }),
    });
    const challenge = async (organizationId: string, headers: Record<string, string>) => {
      const { response } = await call(listAttachments, { path: { organizationId }, headers });
      expect(response.status).toBe(401);
      return response.headers.get('www-authenticate');
    };
    const metadata = (organizationId: string) => resourceMetadataUrl({ type: 'api', organizationId });

    // No proof: where to get a token, with no error, since nothing was rejected.
    const organizationId = client.org.id;
    expect(await challenge(organizationId, { 'Content-Type': 'application/json' })).toBe(`Bearer resource_metadata="${metadata(organizationId)}"`);
    // A rejected API key or access token: `invalid_token` and why, so the client knows to get a new one.
    expect(await challenge(organizationId, bearerHeaders(`${client.clientSecret}x`))).toBe(
      `Bearer error="invalid_token", error_description="invalid_api_key", resource_metadata="${metadata(organizationId)}"`,
    );
    const otherId = generateId();
    expect(await challenge(otherId, bearerHeaders(String(body.access_token)))).toBe(
      `Bearer error="invalid_token", error_description="invalid_token", resource_metadata="${metadata(otherId)}"`,
    );
    // A hostile organization id goes percent-encoded into the header: the response stays a 401 and gains no parameter.
    for (const hostile of ['a\nb', 'a\r\nb', 'a", error="x', 'ä']) {
      expect(await challenge(hostile, { 'Content-Type': 'application/json' })).toBe(`Bearer resource_metadata="${metadata(hostile)}"`);
    }
  });

  it('takes a client identified by its metadata document through consent to a token', async () => {
    const clientId = 'https://mcp-client.example/metadata.json';
    const redirectUri = 'http://localhost:9999/callback';
    const restore = serveClientMetadataDocuments({
      [clientId]: {
        client_name: 'MCP client',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
    });
    try {
      const { org, user } = await orgWithAdmin();
      const resource = resourceUri({ type: 'mcp', organizationId: org.id });
      const result = await authorizationCodeToken(oauth.issuer, {
        clientId,
        redirectUri,
        scope: 'attachment:read',
        resource,
        sessionCookie: user.sessionCookie,
      });
      // The page states where the authorization goes, which the client's own host does not tell.
      expect(result.consent).toMatchObject({ client: { id: clientId, kind: 'cimd' }, redirectHost: 'localhost:9999', rejection: null });
      expect(result.status).toBe(200);
      const token = await verifyAccessToken(String(result.body.access_token), { type: 'mcp', organizationId: org.id });
      expect(token).toMatchObject({ kind: 'user', actorId: user.id, clientId, scopes: ['attachment:read'] });
      // The standard claims beside the app's own: how the consenting session was proven, and when.
      const claims = decodeJwt(String(result.body.access_token));
      expect(claims.amr).toEqual(expect.arrayContaining(['mfa']));
      expect(claims.auth_time).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));

      // A session stepped up by an institution's asserted MFA also meets the `factor` step-up kind, and its tokens say so.
      const { cookie } = await insertTestSession(user, { authMethod: 'surfconext', steppedUpVia: 'sso' });
      const federated = await authorizationCodeToken(oauth.issuer, {
        clientId,
        redirectUri,
        scope: 'attachment:read',
        resource,
        sessionCookie: cookie,
      });
      expect(federated.status).toBe(200);
      expect(decodeJwt(String(federated.body.access_token)).amr).toEqual(expect.arrayContaining(['ext:surfconext', 'mfa']));
    } finally {
      restore();
    }
  });

  it('lets a desktop client that declares a loopback redirect URI use any port, and tells the consent page', async () => {
    const clientId = 'https://desktop-client.example/metadata.json';
    // No `application_type`, and no port: the client binds a free one per sign-in.
    const restore = serveClientMetadataDocuments({
      [clientId]: { client_name: 'Desktop client', redirect_uris: ['http://localhost/callback'], token_endpoint_auth_method: 'none' },
    });
    try {
      const { org, user } = await orgWithAdmin();
      const input = {
        clientId,
        scope: 'attachment:read',
        resource: resourceUri({ type: 'mcp', organizationId: org.id }),
        sessionCookie: user.sessionCookie,
      };
      const { status, consent } = await authorizationCodeToken(oauth.issuer, { ...input, redirectUri: 'http://localhost:51234/callback' });
      expect({ status, consent }).toMatchObject({ status: 200, consent: { redirectHost: 'localhost:51234', loopback: true } });

      // Only the port is free: another path, or another host, is no redirect URI of this client.
      for (const redirectUri of ['http://localhost:51234/other', 'http://evil.example:51234/callback']) {
        expect(await startAuthorization(oauth.issuer, { ...input, redirectUri })).toMatchObject({ status: 400, uid: null });
      }
    } finally {
      restore();
    }
  });

  it('lists a consent as an authorized app and revokes it with its tokens', async () => {
    const { org, user, headers } = await orgWithAdmin();
    const resource = resourceUri({ type: 'mcp', organizationId: org.id });
    const grant = new oauth.provider.Grant({ accountId: user.id, clientId: 'https://client.example/metadata.json' });
    grant.addResourceScope(resource, 'attachment:read attachment:write');
    const grantId = await grant.save();
    const refresh = new oauth.provider.RefreshToken({
      accountId: user.id,
      // The provider's Client class is not constructible outside its own lifecycle; the model reads only clientId.
      client: { clientId: grant.clientId } as never,
      grantId,
      gty: 'authorization_code',
      scope: 'attachment:read',
    });
    await refresh.save();

    const listed = await call(listAuthorizedApps, { headers });
    expect(listed.response.status).toBe(200);
    const { results: items } = dataOf(listed);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: grantId, resources: [resource] });
    expect(items[0].scopes.sort()).toEqual(['attachment:read', 'attachment:write']);

    const revoked = await call(deleteAuthorizedApp, { path: { authorizedAppId: grantId }, headers });
    expect(revoked.response.status).toBe(204);

    const rows = await db.select().from(oidcPayloadsTable).where(eq(oidcPayloadsTable.grantId, grantId));
    expect(rows).toHaveLength(0);
    expect(await oauth.provider.Grant.find(grantId)).toBeUndefined();
  });
});
