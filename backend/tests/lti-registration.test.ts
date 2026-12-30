// review:unreviewed

import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { createLtiRegistrationLink, listLtiConnections } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { baseDb as db } from '#/db/db';
import type { GuardedTransport } from '#/lib/guarded-fetch';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { ltiKeySetUrl } from '#/modules/auth/flows/lti/lti-urls';
import { registrationRejectionPage } from '#/modules/auth/flows/lti/registration/helpers/registration-page';
import { registerLtiPlatformOp } from '#/modules/auth/flows/lti/registration/operations/register-lti-platform';
import { connectionsTable } from '#/modules/connections/connections-db';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from './fixtures';
import { createTestOrganization, expectRejection } from './helpers';
import { canvasPlatform } from './lti-platform-fixtures';
import { decodeHtml } from './oauth-helpers';
import { createFactorOrgUser } from './security/helpers';
import { createAppClient } from './test-client';
import { clearDatabase, setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey', 'lti'] });

afterEach(async () => await clearDatabase());

const issuer = 'https://platform.example.edu';
const configurationUrl = `${issuer}/.well-known/openid-configuration`;

/** A platform's OpenID configuration as the spec requires it. */
const platformConfiguration = (overrides: Record<string, unknown> = {}) => ({
  issuer,
  authorization_endpoint: `${issuer}/lti/authorize`,
  registration_endpoint: `${issuer}/lti/register`,
  jwks_uri: `${issuer}/lti/jwks`,
  token_endpoint: `${issuer}/lti/token`,
  authorization_server: `${issuer}/lti/token-audience`,
  token_endpoint_auth_methods_supported: ['private_key_jwt'],
  token_endpoint_auth_signing_alg_values_supported: ['RS256'],
  scopes_supported: ['openid'],
  response_types_supported: ['id_token'],
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['RS256'],
  claims_supported: ['sub', 'iss'],
  'https://purl.imsglobal.org/spec/lti-platform-configuration': {
    product_family_code: 'example-lms',
    version: '1.0',
    messages_supported: [{ type: 'LtiResourceLinkRequest' }],
  },
  ...overrides,
});

/** A platform that reads the registration's key set before it responds, as Brightspace does. */
function fakePlatform(configuration = platformConfiguration(), { clientId = `client-${nanoid(8)}`, onConfiguration = async () => {} } = {}) {
  const registrations: { authorization: string | undefined; body: Record<string, unknown>; keySetStatus: number }[] = [];
  const requests: string[] = [];
  const transport: GuardedTransport = async ({ url, method, headers, body }) => {
    requests.push(`${method} ${url.href}`);
    if (method === 'GET' && url.href === configurationUrl) {
      await onConfiguration();
      return Response.json(configuration);
    }
    if (method === 'POST' && url.href === configuration.registration_endpoint) {
      const request = JSON.parse(body ?? '{}') as Record<string, unknown> & { jwks_uri: string };
      const { apiApp } = await import('#/routes');
      const keySet = await apiApp.request(new URL(request.jwks_uri).pathname);
      registrations.push({ authorization: headers.Authorization, body: request, keySetStatus: keySet.status });
      return Response.json({ client_id: clientId, 'https://purl.imsglobal.org/spec/lti-tool-configuration': { deployment_id: 'deployment-1' } });
    }
    return new Response(null, { status: 404 });
  };
  return { options: { transport, resolve: async () => [{ address: '1.1.1.1', family: 4 }] }, registrations, requests, clientId };
}

const heldConnection = (organizationId: string, issuerOf: string, clientId: string) => ({
  organizationId,
  kind: 'lti' as const,
  issuer: issuerOf,
  clientId,
  name: clientId,
  status: 'active' as const,
  config: {
    authorizationEndpoint: `${issuerOf}/a`,
    tokenEndpoint: `${issuerOf}/t`,
    jwksUri: `${issuerOf}/k`,
    productFamilyCode: 'x',
    version: '1',
  },
  privateJwk: 'a key the check needs, never decrypted',
});

/** Runs a rejection page's one script against a frame's parent, and clicks its button when `click` is set. */
function runPageScript(page: string, { click = false } = {}) {
  const [open, close] = ['<script>', '</script>'];
  const start = page.indexOf(open);
  const script = start < 0 ? '' : page.slice(start + open.length, page.indexOf(close, start));
  const posted: unknown[] = [];
  const listeners: Record<string, () => void> = {};
  const window = { parent: { postMessage: (message: unknown) => posted.push(message) }, opener: null };
  const document = { getElementById: () => ({ addEventListener: (type: string, listener: () => void) => (listeners[type] = listener) }) };
  new Function('window', 'document', script)(window, document);
  if (click) listeners.click?.();
  return posted;
}

describe('LTI registration', async () => {
  const call = await createAppClient();

  async function createRegistrationLink(role = adminRole) {
    const org = await createTestOrganization();
    const user = await createFactorOrgUser(org.id, `lti-${nanoid(8)}`, role);
    const result = await call(createLtiRegistrationLink, {
      path: { organizationId: org.id },
      headers: { ...defaultHeaders, Cookie: user.sessionCookie },
    });
    const created = result.data;
    return { org, user, result, link: created ? (new URL(created.url).searchParams.get('link') ?? '') : '' };
  }

  // The launch builds on this connection; its key set is already served while the platform handles the registration.
  it("stores the platform's connection with the client id it returned, written by the admin who created the link", async () => {
    const { org, user, link } = await createRegistrationLink();
    const platform = fakePlatform();

    await registerLtiPlatformOp({ link, openid_configuration: configurationUrl, registration_token: 'platform-token' }, platform.options);

    const [connection] = await db.select().from(connectionsTable).where(eq(connectionsTable.organizationId, org.id));
    expect(connection).toMatchObject({
      kind: 'lti',
      issuer,
      clientId: platform.clientId,
      status: 'active',
      createdBy: user.id,
      config: {
        authorizationEndpoint: `${issuer}/lti/authorize`,
        authorizationServer: `${issuer}/lti/token-audience`,
        jwksUri: `${issuer}/lti/jwks`,
      },
    });
    expect(platform.registrations[0]).toMatchObject({
      authorization: 'Bearer platform-token',
      body: { token_endpoint_auth_method: 'private_key_jwt', jwks_uri: ltiKeySetUrl(connection.id) },
      keySetStatus: 200,
    });
  });

  // Contract: hosted Canvas reads its privacy level from a member of its own (canvas-lms `Lti::IMS::Registration`).
  it('asks Canvas only for the name and email the app keeps, keeps its account domain, and sends Canvas members to Canvas alone', async () => {
    const toolConfiguration = 'https://purl.imsglobal.org/spec/lti-tool-configuration';
    const privacyLevel = 'https://canvas.instructure.com/lti/privacy_level';
    const registerAtCanvas = async (clientId: string) => {
      const canvas = canvasPlatform('school.instructure.com', clientId);
      const requests: Record<string, Record<string, unknown>>[] = [];
      const transport: GuardedTransport = async ({ url, method, body }) => {
        if (method === 'GET' && url.href === canvas.configurationUrl) return Response.json(canvas.configuration);
        if (method !== 'POST' || url.href !== canvas.configuration.registration_endpoint) return new Response(null, { status: 404 });
        requests.push(JSON.parse(body ?? '{}') as Record<string, Record<string, unknown>>);
        return Response.json(canvas.registration, { status: 201 });
      };
      const { link } = await createRegistrationLink();
      const connection = await registerLtiPlatformOp(
        { link, openid_configuration: canvas.configurationUrl },
        { transport, resolve: async () => [{ address: '1.1.1.1', family: 4 }] },
      );
      return { request: requests[0]?.[toolConfiguration], connection };
    };

    const named = await registerAtCanvas('10000000000001');
    expect([named.request?.[privacyLevel], named.connection.config.pageOrigin]).toEqual(['name_only', 'https://school.instructure.com']);
    onTestFinished(overrideConfig(appConfig, { ltiAsksEmail: true }));
    expect((await registerAtCanvas('10000000000002')).request?.[privacyLevel]).toBe('public');
    onTestFinished(overrideConfig(appConfig, { ltiNamedRoles: [] }));
    const unnamed = (await registerAtCanvas('10000000000003')).request;
    expect([unnamed?.[privacyLevel], unnamed?.claims]).toEqual(['email_only', ['iss', 'sub', 'email']]);

    const { link } = await createRegistrationLink();
    const other = fakePlatform();
    const connection = await registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, other.options);
    expect(JSON.stringify(other.registrations[0].body[toolConfiguration])).not.toMatch(/placements|canvas\.instructure\.com/);
    expect(connection.config.pageOrigin).toBeUndefined();
  });

  // Attack: the account domain goes into the login and launch pages' `frame-ancestors`, and must be a bare host.
  it('rejects a configuration whose account domain is no bare host', async () => {
    const platformMember = 'https://purl.imsglobal.org/spec/lti-platform-configuration';
    for (const accountDomain of ['*.instructure.com', 'school.example.edu https://elsewhere.example.com', 'school.example.edu/path']) {
      const { org, link } = await createRegistrationLink();
      const base = platformConfiguration();
      const accountDomainMember = { 'https://canvas.instructure.com/lti/account_domain': accountDomain };
      const platform = fakePlatform(platformConfiguration({ [platformMember]: { ...base[platformMember], ...accountDomainMember } }));

      await expect(registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, platform.options)).rejects.toMatchObject({
        type: 'lti_configuration_invalid',
      });
      expect(platform.registrations).toHaveLength(0);
      expect(await db.select().from(connectionsTable).where(eq(connectionsTable.organizationId, org.id))).toEqual([]);
    }
  });

  // A rejected registration leaves nothing behind, and the admins' list hides its connection while it is pending.
  it('deletes the pending connection of a registration the platform rejects, and its key set is served no more', async () => {
    const { org, user, link } = await createRegistrationLink();
    const keySets: string[] = [];
    const listed: unknown[] = [];
    const rejecting: GuardedTransport = async ({ url, method, body }) => {
      if (method === 'GET' && url.href === configurationUrl) return Response.json(platformConfiguration());
      keySets.push((JSON.parse(body ?? '{}') as { jwks_uri: string }).jwks_uri);
      const path = { organizationId: org.id };
      listed.push((await call(listLtiConnections, { path, headers: { ...defaultHeaders, Cookie: user.sessionCookie } })).data);
      return Response.json({ error: 'invalid_client_metadata' }, { status: 400 });
    };

    await expect(
      registerLtiPlatformOp(
        { link, openid_configuration: configurationUrl },
        { transport: rejecting, resolve: async () => [{ address: '1.1.1.1', family: 4 }] },
      ),
    ).rejects.toMatchObject({ type: 'lti_registration_rejected' });
    expect(listed).toEqual([{ results: [], totalSize: 0 }]);
    expect(await db.select().from(connectionsTable).where(eq(connectionsTable.organizationId, org.id))).toEqual([]);
    const { apiApp } = await import('#/routes');
    expect((await apiApp.request(new URL(keySets[0]).pathname)).status).toBe(404);
  });

  // Contract: a rejection page stays in the platform's frame until the person closes it, which tells the platform.
  it('rejects a link used before, on a page any platform may frame that closes only by its button', async () => {
    const { link } = await createRegistrationLink();
    await registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, fakePlatform().options);

    const { apiApp } = await import('#/routes');
    const response = await apiApp.request(`/auth/lti/register?${new URLSearchParams({ link, openid_configuration: configurationUrl })}`);

    expect(response.status).toBe(401);
    expect(response.headers.get('Content-Security-Policy')).toContain('frame-ancestors https:');
    expect(response.headers.get('X-Frame-Options')).toBeNull();
    const page = await response.text();
    expect(runPageScript(page)).toEqual([]);
    expect(runPageScript(page, { click: true })).toEqual([{ subject: 'org.imsglobal.lti.close' }]);
  });

  it('rejects an expired link', async () => {
    const { link } = await createRegistrationLink();
    await db
      .update(tokensTable)
      .set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(tokensTable.kind, 'lti-registration'));

    await expect(registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, fakePlatform().options)).rejects.toMatchObject({
      type: 'lti-registration_expired',
    });
  });

  // A configuration specifying another platform's issuer would let launches signed by that platform pass.
  it('rejects a configuration whose issuer is not the address it is served from', async () => {
    const { link } = await createRegistrationLink();
    const platform = fakePlatform(platformConfiguration({ issuer: 'https://other-platform.example.edu' }));

    await expect(registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, platform.options)).rejects.toMatchObject({
      type: 'lti_configuration_invalid',
    });
    expect(platform.registrations).toHaveLength(0);
  });

  it('rejects a platform that does not offer private_key_jwt', async () => {
    const { link } = await createRegistrationLink();
    const platform = fakePlatform(platformConfiguration({ token_endpoint_auth_methods_supported: ['client_secret_basic'] }));

    await expect(registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, platform.options)).rejects.toMatchObject({
      type: 'lti_platform_unsupported',
    });
    expect(platform.registrations).toHaveLength(0);
  });

  // Attack: a tenant that adds connections without end holds every slot of the member import.
  it("rejects a registration link and a registration past the tenant's quota of LTI connections, keeping the link", async () => {
    const { org, user, link } = await createRegistrationLink();
    const quota = appConfig.defaultRestrictions.quotas.ltiConnection ?? 0;
    await db
      .insert(connectionsTable)
      .values(Array.from({ length: quota }, (_, index) => heldConnection(org.id, `https://held-${index}.example.edu`, `held-${index}`)));

    const platform = fakePlatform();
    await expect(registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, platform.options)).rejects.toMatchObject({
      type: 'lti_connection_limit_reached',
    });
    expect(platform.requests).toEqual([]);
    expect(await db.select().from(connectionsTable).where(eq(connectionsTable.organizationId, org.id))).toHaveLength(quota);
    const path = { organizationId: org.id };
    await expectRejection(
      await call(createLtiRegistrationLink, { path, headers: { ...defaultHeaders, Cookie: user.sessionCookie } }),
      403,
      'lti_connection_limit_reached',
    );

    await db.delete(connectionsTable).where(eq(connectionsTable.issuer, 'https://held-0.example.edu'));
    await registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, platform.options);
    expect(platform.registrations).toHaveLength(1);
  });

  // Another registration takes the last slot while this one asks the platform; the check under the quota lock rejects.
  it('rejects a registration that loses the last slot after the link is spent, saying the link is used', async () => {
    const { org, link } = await createRegistrationLink();
    const quota = appConfig.defaultRestrictions.quotas.ltiConnection ?? 0;
    const held = Array.from({ length: quota - 1 }, (_, index) => heldConnection(org.id, `https://held-${index}.example.edu`, `held-${index}`));
    if (held.length) await db.insert(connectionsTable).values(held);
    const takeLastSlot = async () => {
      await db.insert(connectionsTable).values(heldConnection(org.id, 'https://other.example.edu', 'other'));
    };
    const platform = fakePlatform(platformConfiguration(), { onConfiguration: takeLastSlot });

    await expect(registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, platform.options)).rejects.toMatchObject({
      type: 'lti_connection_limit_reached_link_used',
    });
    expect(platform.registrations).toHaveLength(0);
    expect(await db.select().from(connectionsTable).where(eq(connectionsTable.organizationId, org.id))).toHaveLength(quota);
    await expect(registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, fakePlatform().options)).rejects.toMatchObject({
      type: 'lti-registration_not_found',
    });
  });

  // Attack: a configuration address the app never contacts is rejected before any request and before the link is spent.
  it('rejects a configuration address on a private network without a request, keeping the link', async () => {
    const { link } = await createRegistrationLink();
    const platform = fakePlatform();

    const privateAddress = 'https://10.0.0.5/.well-known/openid-configuration';
    await expect(registerLtiPlatformOp({ link, openid_configuration: privateAddress }, platform.options)).rejects.toMatchObject({
      type: 'lti_configuration_address_rejected',
    });
    expect(platform.requests).toEqual([]);

    await registerLtiPlatformOp({ link, openid_configuration: configurationUrl }, platform.options);
    expect(platform.registrations).toHaveLength(1);
  });

  // Attack: a client id another tenant holds for this issuer is rejected without identifying that tenant or its connection.
  it('rejects a client id the platform gave before, identifying the connection only to its own tenant', async () => {
    const own = await createRegistrationLink();
    const ownPlatform = fakePlatform();
    await db.insert(connectionsTable).values(heldConnection(own.org.id, issuer, ownPlatform.clientId));
    await expect(registerLtiPlatformOp({ link: own.link, openid_configuration: configurationUrl }, ownPlatform.options)).rejects.toMatchObject({
      type: 'lti_platform_already_connected',
    });

    const other = await createTestOrganization();
    const elsewhere = await createRegistrationLink();
    const otherPlatform = fakePlatform();
    const [held] = await db
      .insert(connectionsTable)
      .values(heldConnection(other.id, issuer, otherPlatform.clientId))
      .returning();
    const rejected = await registerLtiPlatformOp({ link: elsewhere.link, openid_configuration: configurationUrl }, otherPlatform.options).catch(
      (err: unknown) => err,
    );
    const response = await new Hono<Env>().get('/', (ctx) => registrationRejectionPage(ctx, rejected)).request('/');
    const page = decodeHtml(await response.text());
    expect(response.status).toBe(409);
    expect(page).toContain(new AppError(409, 'lti_client_id_taken', 'warn').message);
    expect(page).not.toContain(other.id);
    expect(page).not.toContain(held.id);
    expect(await db.select().from(connectionsTable).where(eq(connectionsTable.organizationId, elsewhere.org.id))).toEqual([]);
  });

  it('rejects a member creating a registration link', async () => {
    const { result } = await createRegistrationLink(memberRole);
    await expectRejection(result, 403, 'forbidden');
  });
});
