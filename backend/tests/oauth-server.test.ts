import { eq } from 'drizzle-orm';
import { decodeJwt } from 'jose';
import { nanoid } from 'nanoid';
import { deleteConnectedApp, listAttachments, listConnectedApps, updateOrganization } from 'sdk';
import { appConfig } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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
  startTestOauthServer,
  type TestOauthServer,
} from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser } from './security/helpers';
import { createAppClient } from './test-client';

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
    const user = await createFactorOrgUser(call, org.tenantId, org.id, `admin-${nanoid(8)}`, adminRole);
    return { org, user, headers: { ...defaultHeaders, Cookie: user.sessionCookie } };
  }

  /** An organization with its admin, and a service account there whose key is its client secret (D12). */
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

  it('issues a client_credentials token to a service account, bound to a tenant resource', async () => {
    const client = await serviceAccountClient();
    const resource = resourceUri({ face: 'api', tenantId: client.org.tenantId });
    const { status, body } = await clientCredentials(client, { scope: 'attachment:read', resource });
    expect(status).toBe(200);
    expect(body.token_type).toBe('Bearer');

    const token = await verifyAccessToken(String(body.access_token), { tenantId: client.org.tenantId });
    expect(token).toMatchObject({ kind: 'service', actorId: client.clientId, tenantId: client.org.tenantId, scopes: ['attachment:read'] });

    // Scheme, host and tenant id in capitals name the same resource, and the token carries the audience the guards build.
    const shouted = `${appConfig.backendUrl.replace(/^[^/]+\/\/[^/]+/, (origin) => origin.toUpperCase())}/tenants/${client.org.tenantId.toUpperCase()}`;
    const capitals = await clientCredentials(client, { scope: 'attachment:read', resource: shouted });
    expect(capitals.status).toBe(200);
    await expect(verifyAccessToken(String(capitals.body.access_token), { tenantId: client.org.tenantId })).resolves.toMatchObject({
      kind: 'service',
    });
  });

  it('refuses a wrong client secret and a resource outside this deployment', async () => {
    const client = await serviceAccountClient();
    const resource = resourceUri({ face: 'api', tenantId: client.org.tenantId });

    const wrongSecret = await clientCredentials({ ...client, clientSecret: `${client.clientSecret}x` }, { resource });
    expect(wrongSecret.status).toBe(401);
    expect(wrongSecret.body.error).toBe('invalid_client');

    const foreign = await clientCredentials(client, { resource: 'https://elsewhere.example/t/x' });
    expect(foreign.status).toBe(400);
    expect(foreign.body.error).toBe('invalid_target');
  });

  it('authenticates the token at the API as the service account, masked by the token scopes', async () => {
    const client = await serviceAccountClient();
    const resource = resourceUri({ face: 'api', tenantId: client.org.tenantId });
    const { body } = await clientCredentials(client, { scope: 'attachment:read', resource });
    const jwt = String(body.access_token);

    const read = await call(listAttachments, { path: { tenantId: client.org.tenantId, organizationId: client.org.id }, headers: bearerHeaders(jwt) });
    expect(read.response.status).toBe(200);

    // The account is an admin, the token only carries attachment:read: the route's organization scope refuses it.
    const write = await call(updateOrganization, {
      path: { tenantId: client.org.tenantId, organizationId: client.org.id },
      body: { name: 'Should not happen' },
      headers: bearerHeaders(jwt),
    });
    expect({ status: write.response.status, error: write.error }).toMatchObject({ status: 403, error: { reason: 'insufficient_scope' } });

    const otherTenant = await call(listAttachments, { path: { tenantId: 'other01', organizationId: client.org.id }, headers: bearerHeaders(jwt) });
    expect(otherTenant.response.status).toBe(401);
  });

  it('answers every machine 401 at the API with a challenge that names the tenant metadata (RFC 9728 §5.1)', async () => {
    const client = await serviceAccountClient();
    const { body } = await clientCredentials(client, {
      scope: 'attachment:read',
      resource: resourceUri({ face: 'api', tenantId: client.org.tenantId }),
    });
    const challenge = async (tenantId: string, headers: Record<string, string>) => {
      const { response } = await call(listAttachments, { path: { tenantId, organizationId: client.org.id }, headers });
      expect(response.status).toBe(401);
      return response.headers.get('www-authenticate');
    };
    const metadata = (tenantId: string) => resourceMetadataUrl({ face: 'api', tenantId });

    // No proof: where to get a token, with no error, since nothing was refused.
    const tenantId = client.org.tenantId;
    expect(await challenge(tenantId, { 'Content-Type': 'application/json' })).toBe(`Bearer resource_metadata="${metadata(tenantId)}"`);
    // A refused key or token: `invalid_token` and why, so the client knows to get a new one.
    expect(await challenge(tenantId, bearerHeaders(`${client.clientSecret}x`))).toBe(
      `Bearer error="invalid_token", error_description="invalid_api_key", resource_metadata="${metadata(tenantId)}"`,
    );
    expect(await challenge('other01', bearerHeaders(String(body.access_token)))).toBe(
      `Bearer error="invalid_token", error_description="invalid_token", resource_metadata="${metadata('other01')}"`,
    );
    // A tenant id with a control character, a quote or a non-ASCII letter goes percent-encoded into the header, which
    // a raw one would end or break: the answer stays a 401, never a 500, and no parameter is added.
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
      const resource = resourceUri({ face: 'mcp', tenantId: org.tenantId, organizationId: org.id });
      const result = await authorizationCodeToken(oauth.issuer, {
        clientId,
        redirectUri,
        scope: 'attachment:read',
        resource,
        sessionCookie: user.sessionCookie,
      });
      // The page names where the authorization goes, which the client's own host does not tell.
      expect(result.consent).toMatchObject({ client: { id: clientId, kind: 'cimd' }, redirectHost: 'localhost:9999', refusal: null });
      expect(result.status).toBe(200);
      const token = await verifyAccessToken(String(result.body.access_token), { tenantId: org.tenantId, organizationId: org.id });
      expect(token).toMatchObject({ kind: 'user', actorId: user.id, clientId, scopes: ['attachment:read'] });
      // The standard claims beside the app's own: how the consenting session was proven, and when.
      const claims = decodeJwt(String(result.body.access_token));
      expect(claims.amr).toEqual(expect.arrayContaining(['mfa']));
      expect(claims.auth_time).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));

      // A session an institution's asserted MFA stepped up meets the factor tier too, and its tokens say so.
      const { cookie } = await insertTestSession(user, { authStrategy: 'surfconext', steppedUpVia: 'sso' });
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

  it('lists a consent as a connected app and revokes it with its tokens', async () => {
    const { org, user, headers } = await orgWithAdmin();
    const resource = resourceUri({ face: 'mcp', tenantId: org.tenantId, organizationId: org.id });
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

    const listed = await call(listConnectedApps, { headers });
    expect(listed.response.status).toBe(200);
    const { results: items } = listed.data as { results: { id: string; scopes: string[]; resources: string[] }[] };
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: grantId, resources: [resource] });
    expect(items[0].scopes.sort()).toEqual(['attachment:read', 'attachment:write']);

    const revoked = await call(deleteConnectedApp, { path: { connectedAppId: grantId }, headers });
    expect(revoked.response.status).toBe(204);

    const rows = await db.select().from(oidcPayloadsTable).where(eq(oidcPayloadsTable.grantId, grantId));
    expect(rows).toHaveLength(0);
    expect(await oauth.provider.Grant.find(grantId)).toBeUndefined();
  });
});
