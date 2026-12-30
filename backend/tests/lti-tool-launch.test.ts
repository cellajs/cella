// review:unreviewed

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq, sql } from 'drizzle-orm';
import { decodeJwt, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { nanoid } from 'nanoid';
import { deleteLtiConnection, getMe, getOrganization, inviteMembers, listMyMemberships } from 'sdk';
import { appConfig, hierarchy } from 'shared';
import { embeddedSessionHeader, embeddedSessionParam } from 'shared/api-constants';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AppError, type ErrorKey, resourceErrorTexts } from '#/core/app-error';
import { baseDb as db, getMaintenanceDb } from '#/db/db';
import type { GuardedTransport } from '#/lib/guarded-fetch';
import { i18n } from '#/lib/i18n';
import { lisContextRoles, lisInstitutionRoles, ltiClaims, ltiPreloadParam, ltiTestUserRole } from '#/lib/lti-vocabulary';
import { getPgBoss } from '#/lib/pg-boss';
import { createLtiContextChannel, ltiContextChannelType, ltiContextTypes, ltiKeepsName } from '#/lti.app';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { createSession } from '#/modules/auth/core/sessions/operations/create-session';
import { generateConnectionKey } from '#/modules/auth/flows/lti/connections/helpers/connection-key';
import { encodeLaunchState } from '#/modules/auth/flows/lti/launch/helpers/launch-state';
import { ltiContextsTable } from '#/modules/auth/flows/lti/lti-contexts-db';
import { ltiLaunchUrl } from '#/modules/auth/flows/lti/lti-urls';
import { importLtiMembersOp, ltiMemberImportQueue } from '#/modules/auth/flows/lti/roster/operations/import-lti-members';
import { connectionsTable } from '#/modules/connections/connections-db';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { closeStaleStreams } from '#/modules/entities/operations/stream-session-recheck';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { countTakenSeats } from '#/modules/memberships/operations/organization-seats';
import { type OrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { findConnectionServiceAccountId } from '#/modules/service-accounts/service-accounts-queries';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { identitiesTable } from '#/modules/user/identities-db';
import { usersTable } from '#/modules/user/user-db';
import { getEntityTable } from '#/tables';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from './fixtures';
import {
  authCookie,
  cookieChange,
  createTestOrganization,
  createTestSession,
  createTestUser,
  insertOrgMembership,
  sentEmails,
  sessionRow,
  sessionsOf,
} from './helpers';
import { approveLtiTool, fetchApp, launchLtiTab, pageExchange, placeLtiTool, registerAppAtItself } from './lti-helpers';
import {
  browserKeyCookieOf,
  decodeHtml,
  embeddedHeaders,
  embeddedSessionOf,
  handoffCodeOf,
  redeemHandoff,
  startTestOauthServer,
  type TestOauthServer,
} from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser, orgMembershipOf } from './security/helpers';
import { expectClosedWith, expectStillOpen, readStream } from './security/session-helpers';
import { createAppClient, dataOf } from './test-client';
import { setTestConfig } from './test-utils';

// The context mapping behaves as the template's until a test gives contexts a channel below the organization.
vi.mock('#/lti.app', async () => {
  const { templateLtiApp: template } = await import('./lti-template-defaults');
  return {
    ...template,
    ltiContextChannelType: vi.fn(template.ltiContextChannelType),
    createLtiContextChannel: vi.fn(template.createLtiContextChannel),
    ltiContextTypes: vi.fn(template.ltiContextTypes),
    ltiKeepsName: vi.fn(template.ltiKeepsName),
  };
});

// The app takes both LTI roles: the round trip launches it in itself.
setTestConfig({ enabledAuthMethods: ['passkey', 'lti'] });
overrideConfig(appConfig.has, { ltiPlatform: true });

describe('LTI launch at the app as an LTI tool', async () => {
  const call = await createAppClient();
  const keyServers: Server[] = [];

  afterEach(async () => await clearSecurityTestData());
  afterAll(() => {
    for (const server of keyServers) server.close();
  });

  async function fakePlatform(name: string) {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: `${name}-key`, alg: 'RS256', use: 'sig' };
    const server = createServer((_request, response) => response.end(JSON.stringify({ keys: [jwk] }))).listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    keyServers.push(server);
    return { name, privateKey, kid: jwk.kid, jwksUri: `http://127.0.0.1:${(server.address() as AddressInfo).port}/jwks` };
  }

  type Platform = Awaited<ReturnType<typeof fakePlatform>>;

  /**
   * An active connection whose token endpoint sits on another host, as Brightspace's and Schoology's do: a launch
   * never reads it.
   */
  async function connect(
    platform: Platform,
    { org: existing, clientId = `${platform.name}-client`, pageOrigin }: { org?: OrganizationModel; clientId?: string; pageOrigin?: string } = {},
  ) {
    const org = existing ?? (await createTestOrganization());
    const issuer = `https://${platform.name}.example.com`;
    const id = generateId();
    const [connection] = await db
      .insert(connectionsTable)
      .values({
        id,
        privateJwk: await generateConnectionKey(id),
        organizationId: org.id,
        kind: 'lti',
        issuer,
        clientId,
        name: platform.name,
        status: 'active',
        config: {
          authorizationEndpoint: `${issuer}/authorize`,
          tokenEndpoint: `https://auth.${platform.name}.example.net/token`,
          jwksUri: platform.jwksUri,
          ...(pageOrigin && { pageOrigin }),
          productFamilyCode: 'test',
          version: '1',
        },
      })
      .returning();
    return { org, connection, platform, issuer, clientId };
  }

  type Connected = Awaited<ReturnType<typeof connect>>;

  async function login(connected: Connected) {
    const body = new URLSearchParams({
      iss: connected.issuer,
      client_id: connected.clientId,
      login_hint: 'hint',
      lti_storage_target: '_parent',
    });
    // By form POST, as Canvas and Moodle send it; the app's own platform sends a GET (`launchLtiTab`).
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Origin: new URL(connected.issuer).origin };
    const page = await fetchApp('/auth/lti/login', { method: 'POST', headers, body });
    const exchange = pageExchange(await page.text());
    const next = new URL(exchange.next ?? '');
    return { page, exchange, nonce: next.searchParams.get('nonce') ?? '', state: next.searchParams.get('state') ?? '', value: exchange.value ?? '' };
  }

  /** The claims of a valid resource link launch for the login's nonce. */
  const launchClaims = (connected: Connected, nonce: string, sub = `user-${nanoid(6)}`): JWTPayload => ({
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 300,
    iss: connected.issuer,
    aud: connected.clientId,
    sub,
    nonce,
    name: 'Ada Lovelace',
    [ltiClaims.messageType]: 'LtiResourceLinkRequest',
    [ltiClaims.version]: '1.3.0',
    [ltiClaims.deploymentId]: 'deployment-1',
    [ltiClaims.targetLinkUri]: ltiLaunchUrl(),
    [ltiClaims.resourceLink]: { id: 'resource-1' },
    [ltiClaims.roles]: [lisContextRoles.learner],
    [ltiClaims.context]: { id: 'course-1', label: 'C1', title: 'Course one' },
  });

  const sign = (claims: JWTPayload, platform: Pick<Platform, 'privateKey' | 'kid'>) =>
    new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: platform.kid }).sign(platform.privateKey);

  const tokenPart = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

  const finish = (fields: { id_token: string; state: string; storage_value: string }, headers: Record<string, string> = {}) =>
    fetchApp('/auth/lti/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: appConfig.frontendUrl, 'Sec-Fetch-Site': 'same-origin', ...headers },
      body: new URLSearchParams(fields),
    });

  /** A `changes` entry replaces a claim of the valid launch; an undefined one drops the claim. */
  async function launch(
    connected: Connected,
    changes: Partial<Record<string, unknown>> = {},
    signer: Pick<Platform, 'privateKey' | 'kid'> = connected.platform,
    headers: Record<string, string> = {},
  ) {
    const started = await login(connected);
    const claims = Object.fromEntries(
      Object.entries({ ...launchClaims(connected, started.nonce), ...changes }).filter(([, value]) => value !== undefined),
    );
    const idToken = await sign(claims, signer);
    return { started, idToken, response: await finish({ id_token: idToken, state: started.state, storage_value: started.value }, headers) };
  }

  const expectRejectionPage = async (response: Response, status: number, type: ErrorKey, entityType?: string) => {
    expect(response.status).toBe(status);
    const text = resourceErrorTexts(type, entityType)?.text ?? new AppError(400, type, 'info').message;
    expect(decodeHtml(await response.text())).toContain(text);
    expect(browserKeyCookieOf(response)).toBeUndefined();
  };

  // Attack: no `ltiFrameAncestors` origin or other connection's page origin frames the login and launch pages.
  // Both storage messages go to the connection's authorization origin.
  it("lets only the connection's authorization origin and recorded page origin frame its login and launch pages", async () => {
    onTestFinished(overrideConfig(appConfig, { ltiFrameAncestors: ['https://listed.example.com'] }));
    const connected = await connect(await fakePlatform('canvas-a'), { pageOrigin: 'https://school-a.example.com' });
    await connect(await fakePlatform('canvas-b'), { pageOrigin: 'https://school-b.example.com' });
    // `connect` puts the authorization endpoint under the issuer.
    const authorization = connected.issuer;
    const framing = `frame-ancestors ${authorization} https://school-a.example.com`;
    const frameAncestorsOf = (page: Response) =>
      page.headers
        .get('Content-Security-Policy')
        ?.split('; ')
        .find((directive) => directive.startsWith('frame-ancestors'));

    const started = await login(connected);
    expect([frameAncestorsOf(started.page), started.exchange.origin]).toEqual([framing, authorization]);
    const launchPage = await fetchApp('/auth/lti/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: authorization },
      body: new URLSearchParams({ id_token: await sign(launchClaims(connected, started.nonce), connected.platform), state: started.state }),
    });
    const read = pageExchange(await launchPage.text());
    expect([frameAncestorsOf(launchPage), read.subject, read.origin]).toEqual([framing, 'lti.get_data', authorization]);
  });

  // An attacker holds a platform registration of their own, a launch of someone else, or a frame beside the app's.
  it('rejects forged, replayed, misdirected and incomplete launches, and creates no account for them', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const other = await connect(await fakePlatform('platform-b'));
    const nowSeconds = Math.floor(Date.now() / 1000);

    const rows: { name: string; run: () => Promise<Response>; status: number; type: ErrorKey }[] = [
      {
        name: 'signed by another key',
        run: async () => (await launch(connected, {}, other.platform)).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'unsigned, under the algorithm `none` and the name of the key',
        run: async () => {
          const started = await login(connected);
          const header = tokenPart({ alg: 'none', kid: connected.platform.kid });
          const idToken = `${header}.${tokenPart(launchClaims(connected, started.nonce))}.`;
          return finish({ id_token: idToken, state: started.state, storage_value: started.value });
        },
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'another person under the signature of a valid launch',
        run: async () => {
          const started = await login(connected);
          const claims = launchClaims(connected, started.nonce);
          const [header, , signature] = (await sign(claims, connected.platform)).split('.');
          const idToken = `${header}.${tokenPart({ ...claims, sub: 'someone-else' })}.${signature}`;
          return finish({ id_token: idToken, state: started.state, storage_value: started.value });
        },
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a token of one connection under another',
        run: async () => {
          const started = await login(other);
          const idToken = await sign(launchClaims(other, started.nonce), connected.platform);
          return finish({ id_token: idToken, state: started.state, storage_value: started.value });
        },
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a nonce of another connection',
        run: async () => {
          const started = await login(other);
          const idToken = await sign(launchClaims(connected, started.nonce), connected.platform);
          return finish({ id_token: idToken, state: started.state, storage_value: started.value });
        },
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a valid launch under a state that identifies another connection',
        run: async () => {
          const started = await login(connected);
          const idToken = await sign(launchClaims(connected, started.nonce), connected.platform);
          const state = encodeLaunchState({ nonce: started.nonce, connection: other.connection.id });
          return finish({ id_token: idToken, state, storage_value: started.value });
        },
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a wrong audience',
        run: async () => (await launch(connected, { aud: 'stranger', azp: connected.clientId })).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'an audience of no connection',
        run: async () => (await launch(connected, { aud: 'stranger' })).response,
        status: 401,
        type: 'lti_platform_unknown',
      },
      {
        name: 'another audience beside the client id, with azp identifying the client',
        run: async () => (await launch(connected, { aud: [connected.clientId, 'stranger'], azp: connected.clientId })).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a header that identifies no key, signed by the one key of the set',
        run: async () => {
          const started = await login(connected);
          const claims = launchClaims(connected, started.nonce);
          const idToken = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256' }).sign(connected.platform.privateKey);
          return finish({ id_token: idToken, state: started.state, storage_value: started.value });
        },
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'expired past the leeway',
        run: async () => (await launch(connected, { exp: nowSeconds - 120 })).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a wrong message type',
        run: async () => (await launch(connected, { [ltiClaims.messageType]: 'LtiDeepLinkingRequest' })).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a wrong version',
        run: async () => (await launch(connected, { [ltiClaims.version]: '1.1' })).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'no deployment',
        run: async () => (await launch(connected, { [ltiClaims.deploymentId]: undefined })).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      { name: 'no sub', run: async () => (await launch(connected, { sub: undefined })).response, status: 403, type: 'lti_launch_anonymous' },
      {
        name: 'no roles claim',
        run: async () => (await launch(connected, { [ltiClaims.roles]: undefined })).response,
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'the test user role',
        run: async () => (await launch(connected, { [ltiClaims.roles]: [lisContextRoles.learner, ltiTestUserRole] })).response,
        status: 403,
        type: 'lti_launch_test_user',
      },
      {
        name: 'a wrong stored value',
        run: async () => {
          const started = await login(connected);
          return finish({
            id_token: await sign(launchClaims(connected, started.nonce), connected.platform),
            state: started.state,
            storage_value: 'guessed',
          });
        },
        status: 401,
        type: 'lti-nonce_not_found',
      },
      {
        name: 'no stored value',
        run: async () => {
          const started = await login(connected);
          return finish({
            id_token: await sign(launchClaims(connected, started.nonce), connected.platform),
            state: started.state,
            storage_value: '',
          });
        },
        status: 401,
        type: 'lti_launch_invalid',
      },
      {
        name: 'a finish the browser marks cross-site',
        run: async () => {
          const started = await login(connected);
          const idToken = await sign(launchClaims(connected, started.nonce), connected.platform);
          return finish({ id_token: idToken, state: started.state, storage_value: started.value }, { 'Sec-Fetch-Site': 'cross-site' });
        },
        status: 403,
        type: 'lti_launch_cross_site',
      },
    ];
    for (const row of rows)
      await expectRejectionPage(await row.run(), row.status, row.type).catch((err) => Promise.reject(new Error(`${row.name}: ${err}`)));
    expect(await db.select().from(identitiesTable).where(eq(identitiesTable.kind, 'lti'))).toHaveLength(0);

    // A launch is spent once: the same token and value again find no nonce.
    const valid = await launch(connected);
    expect(valid.response.status).toBe(303);
    const replay = await finish({ id_token: valid.idToken, state: valid.started.state, storage_value: valid.started.value });
    await expectRejectionPage(replay, 401, 'lti-nonce_not_found');
  });

  // Attack: an Instructor, whom the template maps to the most privileged role, gets the organization's least role.
  // Canvas sends institution Administrator to anyone who administers any of its accounts: only a context role provisions.
  it('provisions a Learner and an Instructor at the least privileged role, and rejects institution roles alone and no roles', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const roleOf = async (sub: string) => {
      const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.subject, sub));
      return identity && (await orgMembershipOf(identity.userId, connected.org.id))?.role;
    };

    expect((await launch(connected, { sub: 'lms-learner', [ltiClaims.roles]: [lisContextRoles.learner] })).response.status).toBe(303);
    expect(await roleOf('lms-learner')).toBe(hierarchy.getLeastPrivilegedRole('organization'));
    expect((await launch(connected, { sub: 'lms-teacher', [ltiClaims.roles]: [lisContextRoles.instructor] })).response.status).toBe(303);
    expect(await roleOf('lms-teacher')).toBe(hierarchy.getLeastPrivilegedRole('organization'));
    for (const [sub, roles] of [
      ['lms-admin', [lisInstitutionRoles.administrator]],
      ['lms-staff', [lisInstitutionRoles.staff]],
      ['lms-nobody', []],
    ] as const) {
      await expectRejectionPage((await launch(connected, { sub, [ltiClaims.roles]: roles })).response, 403, 'lti_launch_no_roles');
      expect(await roleOf(sub)).toBeUndefined();
    }
  });

  // Contract: a platform deploys one registration in several places under one client id (LTI Core 1.3, section 3.1.3).
  it('launches every deployment the platform signs', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    for (const deploymentId of ['deployment-2', 'deployment-3'])
      expect((await launch(connected, { [ltiClaims.deploymentId]: deploymentId })).response.status, deploymentId).toBe(303);
  });

  // Attack: the browser key cookie alone, the token alone or a token beside another browser's key reads no session.
  // Bug: a later launch in the same partition replaced the session an open frame sent.
  it('reads the embedded session only with its token beside the browser key it recorded, never the normal one for it, and ends it with its connection', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const embedded = await embeddedSessionOf(fetchApp, (await launch(connected)).response);
    const member = await createFactorOrgUser(connected.org.id, `lti-${nanoid(8)}`, adminRole);
    const both = `${embedded.cookie}; ${member.sessionCookie}`;

    const me = (headers: Record<string, string>) => fetchApp('/me', { headers });
    const userOf = async (headers: Record<string, string>) => dataOf(await call(getMe, { headers })).user;
    const embeddedUser = await userOf(embeddedHeaders({ token: embedded.token, cookie: both }));
    expect(embeddedUser.id).not.toBe(member.id);
    expect((await userOf({ Cookie: both })).id).toBe(member.id);

    expect((await me(embeddedHeaders({ token: '', cookie: both }))).status).toBe(401);
    expect((await me({ Cookie: embedded.cookie })).status).toBe(401);
    expect((await me(embeddedHeaders({ token: embedded.token, cookie: member.sessionCookie }))).status).toBe(401);
    const elsewhereKey = browserKeyCookieOf((await launch(connected)).response)?.pair ?? '';
    expect((await me(embeddedHeaders({ token: embedded.token, cookie: elsewhereKey }))).status).toBe(401);

    const later = await launch(connected, {}, connected.platform, { Cookie: embedded.cookie });
    const laterUser = await userOf(embeddedHeaders(await embeddedSessionOf(fetchApp, later.response)));
    expect(laterUser.id).not.toBe(embeddedUser.id);
    expect((await userOf(embeddedHeaders(embedded))).id).toBe(embeddedUser.id);

    // A launch's account has no proven address: `anonymousGuard` rejects it what it rejects a guest, such as an organization.
    const created = await fetchApp('/organizations:batch-create', {
      method: 'POST',
      headers: { ...embeddedHeaders(embedded), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      body: JSON.stringify([{ id: `temp-${nanoid(8)}`, name: 'Embedded', slug: `embedded-${nanoid(8)}` }]),
    });
    expect(created.status).toBe(403);
    expect(await created.json()).toMatchObject({ type: 'anonymous_session_restricted' });

    const deleted = await call(deleteLtiConnection, {
      path: { organizationId: connected.org.id, ltiConnectionId: connected.connection.id },
      headers: { ...defaultHeaders, Cookie: member.sessionCookie },
    });
    expect(deleted.response.status).toBe(204);
    expect((await me(embeddedHeaders(embedded))).status).toBe(401);
  });

  // Attack: a platform admin signs in as a person whose account also belongs to another tenant or is a system admin.
  it("reaches only its connection's tenant on an embedded session, whatever else the account belongs to", async () => {
    const connected = await connect(await fakePlatform('platform-bound'));
    const embedded = await embeddedSessionOf(fetchApp, (await launch(connected)).response);
    const [{ userId }] = await db.select().from(identitiesTable).where(eq(identitiesTable.connectionId, connected.connection.id));
    const [globex, initech] = [await createTestOrganization(), await createTestOrganization()];
    await insertOrgMembership(userId, globex, { role: adminRole, displayOrder: 2 });
    await getMaintenanceDb('test setup').insert(systemRolesTable).values({ userId, role: 'admin' });

    const organizationOn = async (headers: Record<string, string>, org: OrganizationModel) =>
      (await call(getOrganization, { path: { organizationId: org.id }, headers })).response.status;
    expect(await organizationOn(embeddedHeaders(embedded), connected.org)).toBe(200);
    expect(await organizationOn(embeddedHeaders(embedded), globex)).toBe(403);
    expect(await organizationOn(embeddedHeaders(embedded), initech)).toBe(403);
    const { data } = await call(listMyMemberships, { headers: embeddedHeaders(embedded) });
    expect(data).toMatchObject({ results: [{ organizationId: connected.org.id }], totalSize: 1 });

    // Positive control: the account's own session reaches the other tenant.
    expect(await organizationOn({ Cookie: await createTestSession({ id: userId }) }, globex)).toBe(200);
  });

  // Bug: an embedded session's stream closed right after connecting when its account belonged to another tenant too.
  it('keeps the event stream of an embedded session open while its account belongs to another tenant too', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const embedded = await embeddedSessionOf(fetchApp, (await launch(connected)).response);
    const [{ userId }] = await db.select().from(identitiesTable).where(eq(identitiesTable.connectionId, connected.connection.id));
    await insertOrgMembership(userId, await createTestOrganization(), { role: memberRole, displayOrder: 2 });
    const [{ id: sessionId }] = (await sessionsOf(userId)).filter(({ authMethod }) => authMethod === 'lti');

    const response = await fetchApp(`/me/stream?${new URLSearchParams({ [embeddedSessionParam]: embedded.token })}`, {
      headers: { Cookie: embedded.cookie },
    });
    expect(response.status).toBe(200);
    const stream = readStream(response, sessionId);
    onTestFinished(() => stream.cancel());
    // The first ping follows the check the stream runs once it registered.
    await vi.waitFor(() => expect(stream.ended() || stream.events.some(({ event }) => event === 'ping')).toBe(true));
    expectStillOpen(userId, stream);

    await closeStaleStreams(streamSubscriberManager.all());
    expectStillOpen(userId, stream);

    // Attack: an open stream of a disabled connection's session would keep delivering while requests are rejected with 401.
    await db.update(connectionsTable).set({ status: 'disabled' }).where(eq(connectionsTable.id, connected.connection.id));
    await closeStaleStreams(streamSubscriberManager.all());
    await expectClosedWith(stream, 'reconnect');
  });

  // Attack: a query token is easier to carry off than a header. Only the stream reads it: EventSource sends no header.
  it('reads the embedded token from a query on the event stream alone', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const embedded = await embeddedSessionOf(fetchApp, (await launch(connected)).response);
    const inQuery = (path: string) => `${path}?${new URLSearchParams({ [embeddedSessionParam]: embedded.token })}`;

    const signOut = await fetchApp(inQuery('/auth/sign-out'), {
      method: 'POST',
      headers: { Cookie: embedded.cookie, Origin: appConfig.frontendUrl, 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(signOut.status).toBe(401);
    expect((await fetchApp(inQuery('/me'), { headers: { Cookie: embedded.cookie } })).status).toBe(401);
    expect((await fetchApp('/me', { headers: embeddedHeaders(embedded) })).status).toBe(200);

    const stream = await fetchApp(inQuery('/me/stream'), { headers: { Cookie: embedded.cookie } });
    expect(stream.status).toBe(200);
    await stream.body?.cancel();
  });

  // Attack: a page on the platform's site sends the browser key cookie and may hold a token that left the frame.
  it('rejects cross-site writes on the embedded session', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const embedded = await embeddedSessionOf(fetchApp, (await launch(connected)).response);
    const unredeemed = (await launch(connected, {}, connected.platform, { Cookie: embedded.cookie })).response;
    const crossSite = { Cookie: embedded.cookie, Origin: connected.issuer, 'Sec-Fetch-Site': 'cross-site' };
    const inQuery = (path: string) => `${path}?${new URLSearchParams({ [embeddedSessionParam]: embedded.token })}`;
    const form = { ...crossSite, 'Content-Type': 'application/x-www-form-urlencoded' };
    const rows: { name: string; path: string; init: RequestInit }[] = [
      { name: 'a form post with the query token', path: inQuery('/auth/sign-out'), init: { method: 'POST', headers: form, body: '' } },
      { name: 'a bodyless post with the cookie alone', path: '/auth/sign-out', init: { method: 'POST', headers: crossSite } },
      { name: 'a DELETE with the query token', path: inQuery('/me'), init: { method: 'DELETE', headers: crossSite } },
      {
        name: 'a post to the redeem route',
        path: '/auth/lti:redeem-handoff',
        init: { method: 'POST', headers: { ...crossSite, 'Content-Type': 'text/plain' }, body: JSON.stringify({ code: handoffCodeOf(unredeemed) }) },
      },
    ];
    // The app's origin check rejects each before it reads a session.
    for (const row of rows) expect([row.name, (await fetchApp(row.path, row.init)).status]).toEqual([row.name, 403]);
    expect((await fetchApp('/me', { headers: embeddedHeaders(embedded) })).status).toBe(200);
  });

  // Attack: a hand-over code planted from another browser or carried off redeems nothing beside the wrong browser key.
  it('redeems a hand-over once, beside the browser key its launch kept, while its connection lasts', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const here = (await launch(connected)).response;
    const hereKey = browserKeyCookieOf(here)?.pair ?? '';
    const planted = (await launch(connected)).response;

    expect((await redeemHandoff(fetchApp, handoffCodeOf(planted), hereKey)).status).toBe(401);
    expect((await redeemHandoff(fetchApp, handoffCodeOf(here), '')).status).toBe(401);
    expect((await fetchApp('/me', { headers: embeddedHeaders({ token: handoffCodeOf(here), cookie: hereKey }) })).status).toBe(401);
    expect((await redeemHandoff(fetchApp, handoffCodeOf(here), hereKey)).status).toBe(200);
    expect((await redeemHandoff(fetchApp, handoffCodeOf(here), hereKey)).status).toBe(401);

    const unredeemed = (await launch(connected, {}, connected.platform, { Cookie: hereKey })).response;
    const admin = await createFactorOrgUser(connected.org.id, `lti-${nanoid(8)}`, adminRole);
    const deleted = await call(deleteLtiConnection, {
      path: { organizationId: connected.org.id, ltiConnectionId: connected.connection.id },
      headers: { ...defaultHeaders, Cookie: admin.sessionCookie },
    });
    expect(deleted.response.status).toBe(204);
    expect((await redeemHandoff(fetchApp, handoffCodeOf(unredeemed), hereKey)).status).toBe(401);
  });

  // Attack: a platform keeps launching into a suspended tenant or an ended demo; the demo's end needs no write.
  it('rejects launches into a suspended tenant or a demo past its end as an unknown platform, and seats no one', async () => {
    const hour = 60 * 60 * 1000;
    const written = async () => ({
      memberships: (await db.select().from(membershipsTable)).length,
      identities: (await db.select().from(identitiesTable)).length,
    });
    const rejectsLaunches = async (connected: Connected) => {
      const handedOver = (await launch(connected)).response;
      expect(handedOver.status).toBe(303);
      const started = await login(connected);
      return async () => {
        const before = await written();
        const query = new URLSearchParams({ iss: connected.issuer, client_id: connected.clientId, login_hint: 'hint' });
        expect((await fetchApp(`/auth/lti/login?${query}`)).status).toBe(401);
        const idToken = await sign(launchClaims(connected, started.nonce), connected.platform);
        await expectRejectionPage(
          await finish({ id_token: idToken, state: started.state, storage_value: started.value }),
          401,
          'lti_platform_unknown',
        );
        expect((await redeemHandoff(fetchApp, handoffCodeOf(handedOver), browserKeyCookieOf(handedOver)?.pair ?? '')).status).toBe(401);
        expect(await written()).toEqual(before);
      };
    };

    const suspended = await connect(await fakePlatform('platform-a'));
    const afterSuspension = await rejectsLaunches(suspended);
    await db.update(tenantsTable).set({ status: 'suspended' }).where(eq(tenantsTable.id, suspended.org.id));
    invalidateCache.tenant(suspended.org.id);
    await afterSuspension();

    const demoId = generateId();
    await db.insert(tenantsTable).values({ id: demoId, kind: 'demo', expiresAt: new Date(Date.now() + hour).toISOString() });
    const [demoOrg] = await db
      .insert(organizationsTable)
      .values({ ...mockOrganization(), id: demoId })
      .returning();
    const afterItsEnd = await rejectsLaunches(await connect(await fakePlatform('platform-b'), { org: demoOrg }));
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(Date.now() + 2 * hour);
    await afterItsEnd();
  });

  // Bug: a frame on the app's site sends the app tab's device id; a launch and a sign-in revoked each other's session.
  it('ends no ordinary session on the device with a launch, and no embedded session with a sign-in', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const sub = `lms-${nanoid(6)}`;
    await launch(connected, { sub });
    const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.subject, sub));
    const deviceId = nanoid(24);
    const context = {
      rawIp: null,
      regionCode: null,
      asn: null,
      asnName: null,
      device: { name: null, type: 'desktop', os: 'macOS', osVersion: null, browser: 'Firefox' },
      deviceId,
    } as const;
    const ordinary = await createSession({ id: identity.userId }, context, 'passkey');

    const embedded = await embeddedSessionOf(
      fetchApp,
      (await launch(connected, { sub }, connected.platform, { Cookie: authCookie('device-id', deviceId) })).response,
    );
    expect((await sessionRow(ordinary.sessionId)).revokedAt).toBeNull();

    await createSession({ id: identity.userId }, context, 'passkey');
    expect((await sessionRow(ordinary.sessionId)).revocationReason).toBe('replaced');
    expect((await fetchApp('/me', { headers: embeddedHeaders(embedded) })).status).toBe(200);
  });

  // Bug: a frame keeps no device cookie: each launch counted as a new device and sent a new sign-in email.
  it('records no device for a launch and sends no new sign-in email', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const sub = `lms-${nanoid(6)}`;
    await launch(connected, { sub });
    const person = await createTestUser(`lti-${nanoid(6)}@example.com`);
    // An identity keeps its account: the launch's identity is stored again as this person's.
    const [identity] = await db.delete(identitiesTable).where(eq(identitiesTable.subject, sub)).returning();
    await db.insert(identitiesTable).values({ ...identity, userId: person.id });

    for (let open = 0; open < 2; open++) {
      const finished = (await launch(connected, { sub })).response;
      const redeemed = await redeemHandoff(fetchApp, handoffCodeOf(finished), browserKeyCookieOf(finished)?.pair ?? '');
      expect([redeemed.status, cookieChange(redeemed, 'device-id')]).toEqual([200, undefined]);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentEmails().filter(({ statics, recipient }) => statics.type === 'new-sign-in' && recipient.email === person.email)).toEqual([]);
  });

  it('signs out of the session a request asks for and leaves the other', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const sub = `lms-${nanoid(6)}`;
    const embedded = await embeddedSessionOf(fetchApp, (await launch(connected, { sub })).response);
    const member = await createFactorOrgUser(connected.org.id, `lti-${nanoid(8)}`, adminRole);
    const both = `${embedded.cookie}; ${member.sessionCookie}`;
    const asEmbedded = { [embeddedSessionHeader]: embedded.token };
    const meStatus = async (headers: Record<string, string> = {}) => (await fetchApp('/me', { headers: { Cookie: both, ...headers } })).status;
    const signOut = (headers: Record<string, string> = {}) =>
      fetchApp('/auth/sign-out', {
        method: 'POST',
        headers: { Cookie: both, Origin: appConfig.frontendUrl, 'Sec-Fetch-Site': 'same-origin', ...headers },
      });

    expect((await signOut()).status).toBe(204);
    expect(await meStatus()).toBe(401);
    expect(await meStatus(asEmbedded)).toBe(200);

    expect((await signOut(asEmbedded)).status).toBe(204);
    expect(await meStatus(asEmbedded)).toBe(401);
    // The iframe went, the person left no browser: under this reason their OAuth server sessions stay
    const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.subject, sub));
    expect((await sessionsOf(identity.userId)).map((session) => session.revocationReason)).toEqual(['iframe_closed']);
  });

  // The connection's token goes to the member list address a launch specifies, on any host the guarded fetch takes.
  // A launch without the claim keeps the stored address: Moodle specifies it on some launch paths only.
  it('keeps the membership address a launch specifies, also through a launch without it, and asks for a member import after each launch', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const membershipsUrl = 'https://school.example.net/api/lti/courses/c1/names_and_roles';
    const teacher = (claim?: Record<string, unknown>) => ({ [ltiClaims.roles]: [lisContextRoles.instructor], [ltiClaims.namesRoleService]: claim });
    const kept = async () => {
      const [row] = await db.select().from(ltiContextsTable).where(eq(ltiContextsTable.connectionId, connected.connection.id));
      return { id: row.id, membershipsUrl: row.membershipsUrl };
    };
    const send = vi.mocked((await getPgBoss('producer')).send);
    const requests: URL[] = [];
    const recording: GuardedTransport = async ({ url }) => {
      requests.push(url);
      return new Response(null, { status: 500 });
    };

    const untrusted = [
      { context_memberships_url: 'ftp://school.example.net/memberships', service_versions: ['2.0'] },
      { context_memberships_url: `${membershipsUrl}#elsewhere`, service_versions: ['2.0'] },
      { context_memberships_url: membershipsUrl, service_versions: ['1.0'] },
    ];
    for (const claim of untrusted) {
      expect((await launch(connected, teacher(claim))).response.status).toBe(303);
      expect(await kept()).toMatchObject({ membershipsUrl: null });
    }
    await importLtiMembersOp((await kept()).id, { transport: recording, resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    expect(requests).toEqual([]);
    expect(send).not.toHaveBeenCalled();

    await launch(connected, teacher({ context_memberships_url: membershipsUrl, service_versions: ['2.0'] }));
    const { id: contextId, ...stored } = await kept();
    expect(stored).toEqual({ membershipsUrl });
    expect(send).toHaveBeenCalledWith(ltiMemberImportQueue.name, { contextId }, { singletonKey: contextId, group: { id: connected.connection.id } });

    // A learner's launch asks for one too: the import reads with the connection's token, not the launcher's.
    send.mockClear();
    await launch(connected);
    expect(await kept()).toMatchObject({ membershipsUrl });
    expect(send).toHaveBeenCalledWith(ltiMemberImportQueue.name, { contextId }, { singletonKey: contextId, group: { id: connected.connection.id } });

    // NRPS's prose states one version where its example lists them: a single string reads as a list of one.
    await launch(connected, teacher({ context_memberships_url: membershipsUrl, service_versions: '2.0' }));
    expect(await kept()).toMatchObject({ membershipsUrl });
  });

  // Attack: an import takes away only what a member list once held; Moodle lists a category manager nowhere.
  it('keeps what a launch gave someone the whole list of the context never held, through the import their launch starts', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const membershipsUrl = 'https://school.example.net/api/lti/courses/c1/names_and_roles';
    const editor = { sub: 'lms-editor', [ltiClaims.roles]: [lisContextRoles.instructor] };
    const nrps = { [ltiClaims.namesRoleService]: { context_memberships_url: membershipsUrl, service_versions: ['2.0'] } };
    expect((await launch(connected, { ...editor, ...nrps })).response.status).toBe(303);

    const platform: GuardedTransport = async ({ method }) =>
      method === 'POST'
        ? Response.json({ access_token: 'token', token_type: 'Bearer', expires_in: 3600 })
        : Response.json({ members: [{ user_id: 'lms-student', roles: [lisContextRoles.learner] }] });
    const [context] = await db.select().from(ltiContextsTable).where(eq(ltiContextsTable.connectionId, connected.connection.id));
    await importLtiMembersOp(context.id, { transport: platform, resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    const [row] = await db.select().from(ltiContextsTable).where(eq(ltiContextsTable.id, context.id));
    expect(row).toMatchObject({ importFoundCount: 1, importIssue: null });

    const [identity] = await db
      .select()
      .from(identitiesTable)
      .where(and(eq(identitiesTable.provider, connected.issuer), eq(identitiesTable.subject, 'lms-editor')));
    expect(await orgMembershipOf(identity.userId, connected.org.id)).toMatchObject({ role: hierarchy.getLeastPrivilegedRole('organization') });
  });

  async function limitMembers({ org }: Connected, free = 0) {
    const [tenant] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, org.id));
    const user = (await countTakenSeats({ var: { db } }, { organizationId: org.id })) + free;
    await db
      .update(tenantsTable)
      .set({ restrictions: { ...tenant.restrictions, quotas: { ...tenant.restrictions.quotas, user } } })
      .where(eq(tenantsTable.id, tenant.id));
  }

  // Attack: a person the member limit keeps out of an invitation does not walk in by launching; a member always does.
  it('rejects a launch that needs a seat when the member limit leaves none, and lets a member in', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const member = await createFactorOrgUser(connected.org.id, `lti-${nanoid(8)}`, adminRole);
    await db
      .insert(identitiesTable)
      .values({ userId: member.id, kind: 'lti', organizationId: connected.org.id, provider: connected.issuer, subject: 'lms-member', email: null });
    await limitMembers(connected);

    await expectRejectionPage((await launch(connected)).response, 403, 'lti_member_limit_reached');
    expect(await db.select().from(identitiesTable).where(eq(identitiesTable.provider, connected.issuer))).toHaveLength(1);
    expect((await launch(connected, { sub: 'lms-member' })).response.status).toBe(303);
  });

  // Attack: an archive rejects joining a channel, and a launch is no way around it; a member is never locked out.
  it('rejects a launch that would add a person to an archived course, and lets a member in with the role they hold', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const member = await createFactorOrgUser(connected.org.id, `lti-${nanoid(8)}`, adminRole);
    await db
      .insert(identitiesTable)
      .values({ userId: member.id, kind: 'lti', organizationId: connected.org.id, provider: connected.issuer, subject: 'lms-member', email: null });
    // The template's course is the organization, which only a direct write archives.
    await db.update(organizationsTable).set({ archived: true }).where(eq(organizationsTable.id, connected.org.id));

    await expectRejectionPage((await launch(connected)).response, 403, 'channel_archived', 'organization');
    expect(await db.select().from(identitiesTable).where(eq(identitiesTable.provider, connected.issuer))).toHaveLength(1);
    expect((await launch(connected, { sub: 'lms-member' })).response.status).toBe(303);
    expect(await orgMembershipOf(member.id, connected.org.id)).toMatchObject({ role: adminRole });
  });

  // Attack: a launch without a course is no way in; a context whose types name no LIS course or group counts as none.
  it('signs in only a known member from a launch without a course, and adds no membership, role or seat', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const memberships = () => db.select().from(membershipsTable).where(eq(membershipsTable.organizationId, connected.org.id));
    const outsideCourse = [{ [ltiClaims.context]: undefined }, { [ltiClaims.context]: { id: 'account-1', type: ['Account'] } }];
    const admin = { [ltiClaims.roles]: [lisInstitutionRoles.administrator] };

    for (const changes of outsideCourse)
      await expectRejectionPage((await launch(connected, { sub: 'lms-stranger', ...admin, ...changes })).response, 403, 'lti_launch_no_context');
    expect(await db.select().from(identitiesTable).where(eq(identitiesTable.kind, 'lti'))).toHaveLength(0);

    // An identity the tenant knows from the platform is not enough: its account must hold a seat.
    const seatless = await createTestUser(`lti-${nanoid(8)}@example.com`);
    await db.insert(identitiesTable).values({
      userId: seatless.id,
      kind: 'lti',
      organizationId: connected.org.id,
      provider: connected.issuer,
      subject: 'lms-seatless',
      email: null,
    });
    await expectRejectionPage(
      (await launch(connected, { sub: 'lms-seatless', [ltiClaims.context]: undefined })).response,
      403,
      'lti_launch_no_context',
    );

    expect((await launch(connected, { sub: 'lms-known' })).response.status).toBe(303);
    const before = await memberships();
    const courses = await db.select().from(ltiContextsTable).where(eq(ltiContextsTable.connectionId, connected.connection.id));
    // A plain person's launch without a context carries no role at all (LTI Core 1.3, section 5.3.7).
    for (const changes of outsideCourse) {
      const launched = await launch(connected, { sub: 'lms-known', [ltiClaims.roles]: [], ...changes });
      expect(launched.response.status).toBe(303);
      expect(launched.response.headers.get('Location')).toContain(`channelId=${connected.org.id}`);
    }
    expect(await memberships()).toEqual(before);
    expect(await db.select().from(ltiContextsTable).where(eq(ltiContextsTable.connectionId, connected.connection.id))).toEqual(courses);
  });

  // Attack: an invitation and a launch that both see the last seat free pass the limit together without a shared lock.
  it('lets in one of an invitation and a launch racing for the last seat', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const { org } = connected;
    const admin = await createFactorOrgUser(org.id, `lti-${nanoid(8)}`, adminRole);
    await limitMembers(connected, 1);

    // The quota lock is held until both wait for it: neither counts before the other could.
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding: (pid: number) => void = () => {};
    const locked = new Promise<number>((resolve) => {
      holding = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await lockTenantQuota({ var: { db: tx } }, { organizationId: org.id, key: 'user' });
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      holding(rows[0].pid);
      await released;
    });
    onTestFinished(async () => {
      release();
      await holder.catch(() => undefined);
    });
    const pid = await locked;

    const invited = call(inviteMembers, {
      path: { organizationId: org.id },
      query: { channelId: org.id, channelType: 'organization' },
      body: { emails: [`racer-${nanoid(6)}@example.com`], role: memberRole },
      headers: { ...defaultHeaders, Cookie: admin.sessionCookie },
    });
    const launched = launch(connected);
    await vi.waitFor(async () => {
      const { rows } = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`,
      );
      expect(rows[0].waiting).toBe(2);
    });
    release();
    await holder;

    const [invitation, launching] = await Promise.all([invited, launched]);
    expect([invitation.response.status === 200, launching.response.status === 303].filter(Boolean)).toHaveLength(1);
  });

  // Attack: any tenant's admin can register "a platform" under an issuer whose host serves a file of theirs.
  it("makes a new account for a person another tenant's connection to the same issuer knows, with no membership there", async () => {
    const victim = await connect(await fakePlatform('platform-a'));
    expect((await launch(victim, { sub: 'lms-person' })).response.status).toBe(303);
    const attacker = await connect(await fakePlatform('platform-a'), { clientId: 'attacker-client' });
    expect(attacker.issuer).toBe(victim.issuer);

    expect((await launch(attacker, { sub: 'lms-person' })).response.status).toBe(303);
    const identities = await db.select().from(identitiesTable).where(eq(identitiesTable.provider, victim.issuer));
    const byOrganization = new Map(identities.map(({ organizationId, userId }) => [organizationId, userId]));
    expect(byOrganization.size).toBe(2);
    const attackerAccount = byOrganization.get(attacker.org.id) ?? '';
    expect(attackerAccount).not.toBe(byOrganization.get(victim.org.id));
    expect(await orgMembershipOf(attackerAccount, victim.org.id)).toBeUndefined();
  });

  it('lets a new registration of the same platform take over a course, its channel and its people', async () => {
    const platform = await fakePlatform('platform-a');
    const first = await connect(platform);
    const admin = await createFactorOrgUser(first.org.id, `lti-${nanoid(8)}`, adminRole);
    const teacher = { sub: 'lms-teacher', [ltiClaims.roles]: [lisContextRoles.instructor] };
    const membershipsUrl = 'https://platform-a.example.com/api/lti/courses/course-1/names_and_roles';
    await launch(first, { ...teacher, [ltiClaims.namesRoleService]: { context_memberships_url: membershipsUrl, service_versions: ['2.0'] } });
    await launch(first, { sub: 'lms-student' });
    const courses = () => db.select().from(ltiContextsTable).where(eq(ltiContextsTable.organizationId, first.org.id));
    const [course] = await courses();
    const accounts = async () =>
      (await db.select().from(identitiesTable).where(eq(identitiesTable.organizationId, first.org.id))).map(({ userId }) => userId).sort();
    const people = await accounts();

    const path = { organizationId: first.org.id, ltiConnectionId: first.connection.id };
    const deleted = await call(deleteLtiConnection, { path, headers: { ...defaultHeaders, Cookie: admin.sessionCookie } });
    expect(deleted.response.status).toBe(204);
    expect(await courses()).toEqual([expect.objectContaining({ id: course.id, connectionId: null, membershipsUrl })]);

    const second = await connect(platform, { org: first.org, clientId: 'platform-a-client-again' });
    expect((await launch(second, teacher)).response.status).toBe(303);
    // The takeover's launch specified no member list: the address the old connection specified is cleared.
    expect(await courses()).toEqual([
      expect.objectContaining({ id: course.id, connectionId: second.connection.id, channelId: course.channelId, membershipsUrl: null }),
    ]);
    expect(await accounts()).toEqual(people);
    for (const userId of people) expect(await orgMembershipOf(userId, first.org.id)).toBeDefined();
  });

  // Attack: another connection's launch writes nothing on the course and queues no import, also past the import period.
  // An import signs as the connection that specified the address and sends its token to that address alone.
  it("leaves a course another active connection holds as it is, and provisions that connection's people into it", async () => {
    const platform = await fakePlatform('platform-a');
    const first = await connect(platform);
    const second = await connect(platform, { org: first.org, clientId: 'platform-a-second-school' });
    const claim = (school: string) => ({
      context_memberships_url: `https://${school}.example.net/api/lti/courses/course-1/names_and_roles`,
      service_versions: ['2.0'],
    });
    const teacher = { [ltiClaims.roles]: [lisContextRoles.instructor] };
    const courses = () => db.select().from(ltiContextsTable).where(eq(ltiContextsTable.organizationId, first.org.id));
    const send = vi.mocked((await getPgBoss('producer')).send);

    await launch(first, { ...teacher, [ltiClaims.namesRoleService]: claim('first') });
    const [course] = await courses();
    send.mockClear();
    const elsewhere = {
      [ltiClaims.namesRoleService]: claim('second'),
      [ltiClaims.context]: { id: 'course-1', label: 'OTHER', title: 'Renamed by the second school' },
    };
    for (const changes of [elsewhere, { ...elsewhere, ...teacher }]) {
      expect((await launch(second, changes)).response.status).toBe(303);
      expect(await courses()).toEqual([course]);
    }
    expect(send).not.toHaveBeenCalled();

    const requests: { url: URL; body?: string }[] = [];
    const recording: GuardedTransport = async ({ url, body }) => {
      requests.push({ url, body });
      return new Response(null, { status: 500 });
    };
    await importLtiMembersOp(course.id, { transport: recording, resolve: async () => [{ address: '127.0.0.1', family: 4 }] }).catch(() => undefined);
    expect(requests.map(({ url }) => url.href)).toEqual([first.connection.config.tokenEndpoint]);
    expect(decodeJwt(new URLSearchParams(requests[0].body).get('client_assertion') ?? '')).toMatchObject({ iss: first.clientId });
  });

  // D6: an address across institutions is no proof of the account behind it.
  it('creates a separate account for an email claim an account of another tenant holds', async () => {
    onTestFinished(overrideConfig(appConfig, { ltiAsksEmail: true }));
    const connected = await connect(await fakePlatform('platform-a'));
    const elsewhere = await createTestOrganization();
    const holder = await createFactorOrgUser(elsewhere.id, `lti-${nanoid(8)}`, adminRole);
    const launched = await launch(connected, { email: holder.email });
    expect(launched.response.status).toBe(303);
    const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.kind, 'lti'));
    expect([identity.userId === holder.id, identity.email]).toEqual([false, holder.email]);
    expect(await orgMembershipOf(holder.id, connected.org.id)).toBeUndefined();
  });

  // An app that asks for no addresses holds none: an email a platform sends unasked is dropped.
  it('stores no email from a launch while the app does not ask for one', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    expect((await launch(connected, { email: 'ada@school.example.edu' })).response.status).toBe(303);
    const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.kind, 'lti'));
    expect(identity.email).toBeNull();
  });

  // An app that keeps no names of a role holds none, also after a launch outside a course.
  it('stores no name from a launch for a role the app keeps none of', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    vi.mocked(ltiKeepsName).mockReturnValue(false);
    try {
      expect((await launch(connected, { sub: 'lms-known' })).response.status).toBe(303);
      expect((await launch(connected, { sub: 'lms-known', [ltiClaims.context]: undefined })).response.status).toBe(303);
      const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.kind, 'lti'));
      const [{ name, givenName, familyName }] = await db.select().from(usersTable).where(eq(usersTable.id, identity.userId));
      expect({ name, givenName, familyName }).toEqual({ name: i18n.t('c:anonymous'), givenName: null, familyName: null });
    } finally {
      vi.mocked(ltiKeepsName).mockReset();
    }
  });

  /** A channel type right below the organization for contexts to become: an app-shaped config has one, the template none. */
  const channelBelowOrganization = hierarchy.channelTypes.find((type) => hierarchy.getParent(type) === 'organization');

  // Attack: a platform page nobody opened gives a person an account, a seat or a course through its preloads.
  it('writes nothing for a preload, and signs in only a member whom a launch set up in that course', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const seatless = await createTestUser(`lti-${nanoid(8)}@example.com`);
    await db.insert(identitiesTable).values({
      userId: seatless.id,
      kind: 'lti',
      organizationId: connected.org.id,
      provider: connected.issuer,
      subject: 'lms-seatless',
      email: null,
    });
    expect((await launch(connected, { sub: 'lms-known' })).response.status).toBe(303);
    const written = async () => ({
      identities: await db.select().from(identitiesTable),
      memberships: await db.select().from(membershipsTable),
      contexts: await db.select().from(ltiContextsTable),
    });
    const before = await written();
    const preload = { [ltiClaims.custom]: { [ltiPreloadParam]: 'true' } };

    const notSetUp = [
      { sub: 'lms-stranger' },
      { sub: 'lms-seatless' },
      { sub: 'lms-known', [ltiClaims.context]: { id: 'course-2', title: 'Course two' } },
      { sub: 'lms-stranger', [ltiClaims.context]: undefined },
    ];
    for (const changes of notSetUp)
      await expectRejectionPage((await launch(connected, { ...changes, ...preload })).response, 403, 'lti_launch_not_set_up');
    const known = await launch(connected, { sub: 'lms-known', name: 'Another name', ...preload });
    expect(known.response.status).toBe(303);
    expect(await written()).toEqual(before);
    const { data } = await call(getMe, { headers: embeddedHeaders(await embeddedSessionOf(fetchApp, known.response)) });
    expect(data).toMatchObject({ user: { id: before.identities.find(({ subject }) => subject === 'lms-known')?.userId } });
  });

  // Runs on an app-shaped config: the template has no channel below the organization.
  // Attack: a Learner who sets a context up gains more than its lowest role, or the grants its creator holds.
  it.runIf(channelBelowOrganization)(
    "lets a Learner's first launch set a context up at its lowest role, with the connection's service account as its creator",
    async () => {
      if (!channelBelowOrganization) throw new Error('the config holds no channel below the organization');
      onTestFinished(() => {
        vi.mocked(ltiContextChannelType).mockReset();
        vi.mocked(createLtiContextChannel).mockReset();
      });
      vi.mocked(ltiContextChannelType).mockImplementation(() => channelBelowOrganization);
      // As an app creates one: the creator it is handed, and no membership.
      vi.mocked(createLtiContextChannel).mockImplementation(async (memberCtx, { organization, context, channelType, createdBy }) => {
        const table = getEntityTable(channelType);
        const id = generateId();
        const values: Record<string, unknown> = {
          id,
          entityType: channelType,
          name: context.title ?? context.id,
          slug: `lti-${id.slice(-12)}`,
          createdBy,
          organizationId: organization.id,
        };
        // Cast: an app's channel table, whose insert type the template cannot name.
        await memberCtx.var.db.insert(table).values(values as typeof table.$inferInsert);
        const channel = await resolveEntity(memberCtx, { entityType: channelType, identifier: id, organizationId: organization.id });
        if (!channel) throw new Error('the created channel is not readable');
        return channel;
      });

      const connected = await connect(await fakePlatform('platform-a'));
      expect((await launch(connected, { [ltiClaims.roles]: [lisContextRoles.learner] })).response.status).toBe(303);

      const contexts = await db.select().from(ltiContextsTable).where(eq(ltiContextsTable.organizationId, connected.org.id));
      expect(contexts.map(({ channelType }) => channelType)).toEqual([channelBelowOrganization]);
      const [{ channelId }] = contexts;
      const channelRoles = await db.select({ role: membershipsTable.role }).from(membershipsTable).where(eq(membershipsTable.channelId, channelId));
      expect(channelRoles).toEqual([{ role: hierarchy.getLeastPrivilegedRole(channelBelowOrganization) }]);

      const channel = await resolveEntity(
        { var: { db } },
        { entityType: channelBelowOrganization, identifier: channelId, organizationId: connected.org.id },
      );
      const serviceAccountId = await findConnectionServiceAccountId({ var: { db } }, { connectionId: connected.connection.id });
      expect(serviceAccountId).toBeDefined();
      expect(channel?.createdBy).toBe(serviceAccountId);
    },
  );

  // Attack: a platform sends a mapped course again as a navigation context, which the template maps to no channel.
  it('keeps the channel of a mapped context when a later launch sends it with other types', async () => {
    const connected = await connect(await fakePlatform('platform-a'));
    const course = { id: 'course-1', title: 'Course one', type: ['CourseSection'] };
    expect((await launch(connected, { sub: 'lms-first', [ltiClaims.context]: course })).response.status).toBe(303);

    const later = await launch(connected, { sub: 'lms-later', [ltiClaims.context]: { ...course, type: ['Account'] } });
    expect(later.response.status).toBe(303);
    const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.subject, 'lms-later'));
    expect(await orgMembershipOf(identity.userId, connected.org.id)).toBeDefined();
  });

  /** The app launches itself as the development seed does: the platform in one tenant, the LTI tool in another. */
  async function launchItself(oauth: TestOauthServer) {
    const { toolSide, platformSide, connection, installationId } = await registerAppAtItself(oauth.issuer);
    await approveLtiTool(platformSide, installationId, { releasedFields: ['name'], grantedScopes: ['member:read'] });
    const resourceLinkId = await placeLtiTool(platformSide, installationId);
    const { initiation, loginPage, put, authResponse, get, idToken, finished } = await launchLtiTab(
      oauth.issuer,
      { platformSide, resourceLinkId },
      platformSide.admin.sessionCookie,
    );

    expect(initiation).toMatchObject({ action: `${appConfig.apiAuthUrl}/lti/login`, fields: { lti_storage_target: '_parent' } });
    expect(loginPage.headers.get('Content-Security-Policy')).toContain(`frame-ancestors ${new URL(appConfig.oauthUrl).origin}`);
    expect(put).toMatchObject({ subject: 'lti.put_data', origin: new URL(appConfig.oauthUrl).origin });
    expect(authResponse.action).toBe(ltiLaunchUrl());
    expect(get).toMatchObject({ subject: 'lti.get_data', key: put.key });
    /** Launches the tab again as a page does before the person opens it. */
    const launchAhead = async () =>
      (await launchLtiTab(oauth.issuer, { platformSide, resourceLinkId, preload: true }, platformSide.admin.sessionCookie)).finished;
    return { toolSide, platformSide, connection, claims: decodeJwt(idToken), finished, launchAhead };
  }

  it('launches itself: a tab in one tenant opens the other tenant as an embedded session of a new account', async () => {
    const oauth: TestOauthServer = await startTestOauthServer();
    try {
      const { toolSide, platformSide, connection, finished, launchAhead } = await launchItself(oauth);

      expect(finished.status).toBe(303);
      expect(finished.headers.get('Location')?.split('#')[0]).toBe(
        `${appConfig.frontendUrl}/embed/n?${new URLSearchParams({ organizationId: toolSide.org.id, channelId: toolSide.org.id, channelType: 'organization' })}`,
      );
      for (const attribute of ['Secure', 'HttpOnly', 'SameSite=None', 'Partitioned']) expect(browserKeyCookieOf(finished)?.line).toContain(attribute);

      const [identity] = await db
        .select()
        .from(identitiesTable)
        .where(
          and(eq(identitiesTable.kind, 'lti'), eq(identitiesTable.provider, appConfig.oauthUrl), eq(identitiesTable.subject, platformSide.admin.id)),
        );
      expect(identity).toMatchObject({ connectionId: connection.id });
      expect(identity.userId).not.toBe(platformSide.admin.id);
      expect(await orgMembershipOf(identity.userId, toolSide.org.id)).toMatchObject({ role: hierarchy.getLeastPrivilegedRole('organization') });
      expect(await db.select().from(ltiContextsTable).where(eq(ltiContextsTable.connectionId, connection.id))).toMatchObject([
        { contextId: platformSide.org.id, channelType: 'organization', channelId: toolSide.org.id },
      ]);

      const me = await call(getMe, { headers: embeddedHeaders(await embeddedSessionOf(fetchApp, finished)) });
      expect(me.data).toMatchObject({ user: { id: identity.userId, isAnonymous: true } });
      expect(await db.select().from(membershipsTable).where(eq(membershipsTable.userId, identity.userId))).toHaveLength(1);

      // Contract: the platform's `preload` reaches the tool through the login hint and a custom claim.
      expect((await launchAhead()).status).toBe(303);
      await db.delete(membershipsTable).where(eq(membershipsTable.userId, identity.userId));
      await expectRejectionPage(await launchAhead(), 403, 'lti_launch_not_set_up');
    } finally {
      await oauth.close();
    }
  });

  // Contract and attack: an app whose organization is no LTI context still holds organization tabs.
  it('launches an organization that is no LTI context without a context, and the receiving app provisions nobody new from it', async () => {
    const oauth: TestOauthServer = await startTestOauthServer();
    vi.mocked(ltiContextTypes).mockImplementation(() => null);
    try {
      const { toolSide, finished, claims } = await launchItself(oauth);
      expect(claims).not.toHaveProperty(ltiClaims.context);
      expect(claims).not.toHaveProperty(ltiClaims.namesRoleService);
      expect(claims[ltiClaims.roles]).toEqual([lisInstitutionRoles.administrator]);
      await expectRejectionPage(finished, 403, 'lti_launch_no_context');
      expect(await db.select().from(identitiesTable).where(eq(identitiesTable.organizationId, toolSide.org.id))).toEqual([]);
    } finally {
      vi.mocked(ltiContextTypes).mockReset();
      await oauth.close();
    }
  });
});
