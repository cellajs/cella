// review:unreviewed

import { and, eq, sql } from 'drizzle-orm';
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';
import { nanoid } from 'nanoid';
import { createLtiResourceLink, listLtiResourceLinks, startLtiLaunch, updateLtiResourceLink } from 'sdk';
import { appConfig } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { lisContextRoles, lisContextTypes, lisInstitutionRoles, ltiClaims } from '#/lib/lti-vocabulary';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders, memberRole, overrideConfig } from './fixtures';
import { createSystemAdminUser, createTestSession, expectRejection } from './helpers';
import { installFakeLtiTool, type LtiSide, orgWithAdmin, placeLtiTool } from './lti-helpers';
import { parseForm, sendLtiAuthenticationRequest, startTestOauthServer, type TestOauthServer } from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser } from './security/helpers';
import { createAppClient, dataOf } from './test-client';

vi.mock('#/modules/auth/flows/lti/lti-context-channel.app', async (importOriginal) =>
  (await import('./lti-template-defaults')).templateLtiContextChannel(await importOriginal()),
);
vi.mock('#/modules/lti-platform/launch-context.app', async (importOriginal) =>
  (await import('./lti-template-defaults')).templateLaunchContext(await importOriginal()),
);

overrideConfig(appConfig.has, { ltiPlatform: true });

describe('LTI launch', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  let oauth: TestOauthServer;

  beforeAll(async () => {
    oauth = await startTestOauthServer();
  });

  afterAll(async () => await oauth.close());

  afterEach(async () => await clearSecurityTestData());

  /** Installs a fake LTI tool on `host`, not placed; a null `releasedFields` leaves it pending. */
  const installTool = (org: LtiSide, host: string, releasedFields: ('name' | 'email')[] | null = []) =>
    installFakeLtiTool(oauth.issuer, org, { host, approval: releasedFields && { releasedFields }, placed: false });

  /** Starts a launch as the session of `cookie` and loads its login initiation page like the frame does. */
  async function startLaunch(org: LtiSide, resourceLinkId: string, cookie = org.admin.sessionCookie) {
    const started = await call(startLtiLaunch, {
      path: { ...org.path, ltiResourceLinkId: resourceLinkId },
      headers: { ...defaultHeaders, Cookie: cookie },
    });
    const token = new URL(dataOf(started).url).searchParams.get('token') ?? '';
    const page = await baseApp.fetch(new Request(`http://localhost/lti-launches/~initiate-login?token=${token}`));
    return { page, login: parseForm(await page.text()), cookie };
  }

  type StartedLaunch = Awaited<ReturnType<typeof startLaunch>>;

  /**
   * Sends the fake LTI tool's authentication request for a started launch's login fields, with `changes` over it.
   * @param browserCookie null for a browser without a session
   */
  async function authorize(
    { login, cookie }: StartedLaunch,
    redirectUri: string,
    changes: Record<string, string | undefined> = {},
    browserCookie: string | null = cookie,
  ) {
    const params = {
      scope: 'openid',
      response_type: 'id_token',
      response_mode: 'form_post',
      prompt: 'none',
      client_id: login.fields.client_id,
      redirect_uri: redirectUri,
      login_hint: login.fields.login_hint,
      lti_message_hint: login.fields.lti_message_hint,
      nonce: nanoid(),
      state: nanoid(),
      ...changes,
    };
    const query = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]])));
    return { params, ...(await sendLtiAuthenticationRequest(oauth.issuer, query, browserCookie ?? undefined)) };
  }

  it('launches with an ID token the issuer key set verifies, carrying the required claims and no personal field unless released', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const resourceLinkId = await placeLtiTool(org, tool.installationId);

    const started = await startLaunch(org, resourceLinkId);
    const { page, login } = started;
    expect(page.status).toBe(200);
    expect(login.action).toBe('https://peer-review.example.com/login?lti_storage_target=_parent');
    expect(login.fields).toMatchObject({
      iss: appConfig.oauthUrl,
      client_id: tool.clientId,
      lti_deployment_id: tool.installationId,
      lti_storage_target: '_parent',
    });

    const launch = await authorize(started, tool.redirectUri);
    expect(launch.action).toBe(tool.redirectUri);
    expect(launch.fields.state).toBe(launch.params.state);
    const keySet = createRemoteJWKSet(new URL(`${oauth.issuer}/jwks`));
    const { payload, protectedHeader } = await jwtVerify(launch.fields.id_token, keySet, { issuer: appConfig.oauthUrl, audience: tool.clientId });

    expect(protectedHeader).toMatchObject({ alg: 'RS256', kid: expect.any(String) });
    expect(payload).toMatchObject({
      sub: org.admin.id,
      nonce: launch.params.nonce,
      exp: expect.any(Number),
      iat: expect.any(Number),
      [ltiClaims.messageType]: 'LtiResourceLinkRequest',
      [ltiClaims.version]: '1.3.0',
      [ltiClaims.deploymentId]: tool.installationId,
      [ltiClaims.targetLinkUri]: login.fields.target_link_uri,
      [ltiClaims.resourceLink]: { id: resourceLinkId, title: 'Peer review' },
      [ltiClaims.roles]: [lisContextRoles.instructor, lisInstitutionRoles.administrator],
      [ltiClaims.context]: { id: org.org.id, type: [lisContextTypes.group] },
      [ltiClaims.custom]: { round: '1' },
      [ltiClaims.toolPlatform]: { guid: org.org.id },
    });
    for (const claim of ['name', 'given_name', 'family_name', 'email', 'picture']) expect(payload).not.toHaveProperty(claim);

    // Releasing the name adds only the name claims the LTI tool asked for.
    const named = await installTool(org, 'named.example.com', ['name']);
    const namedLaunch = await authorize(await startLaunch(org, await placeLtiTool(org, named.installationId)), named.redirectUri);
    const { payload: namedPayload } = await jwtVerify(namedLaunch.fields.id_token, keySet, { issuer: appConfig.oauthUrl, audience: named.clientId });
    expect(namedPayload.name).toEqual(expect.any(String));
    for (const claim of ['given_name', 'family_name', 'email', 'picture']) expect(namedPayload).not.toHaveProperty(claim);
  });

  it('rejects in place a redirect_uri the client did not register, and posts every later rejection back with its state', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const started = await startLaunch(org, await placeLtiTool(org, tool.installationId));

    const unregistered = await authorize(started, 'https://stranger.example.com/launch');
    expect(unregistered.response.status).toBe(400);
    expect(unregistered.action).toBe('');

    const noNonce = await authorize(started, tool.redirectUri, { nonce: undefined });
    expect(noNonce.action).toBe(tool.redirectUri);
    expect(noNonce.fields).toMatchObject({ error: 'invalid_request', state: noNonce.params.state });
    expect(noNonce.fields).not.toHaveProperty('id_token');

    // Neither rejection spent the record.
    expect((await authorize(started, tool.redirectUri)).fields).toHaveProperty('id_token');
  });

  it('spends a launch record once, and only for the registration it was started for', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const other = await installTool(org, 'other-tool.example.com');
    const resourceLinkId = await placeLtiTool(org, tool.installationId);

    const started = await startLaunch(org, resourceLinkId);
    expect((await authorize(started, tool.redirectUri)).fields).toHaveProperty('id_token');
    expect((await authorize(started, tool.redirectUri)).fields).toMatchObject({ error: 'login_required' });
    const reloaded = await baseApp.fetch(new Request(`http://localhost/lti-launches/~initiate-login?token=${started.login.fields.lti_message_hint}`));
    expect(reloaded.status).toBe(401);

    const second = await startLaunch(org, resourceLinkId);
    const foreign = await authorize(second, other.redirectUri, { client_id: other.clientId });
    expect(foreign.fields).toMatchObject({ error: 'login_required' });
    expect(foreign.fields).not.toHaveProperty('id_token');
  });

  // Attack: another person's browser runs a member's launch and is signed in as the member (LTI Security 5.1.1.3).
  it('issues the ID token only in the browser session that started the launch', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const resourceLinkId = await placeLtiTool(org, tool.installationId);
    const otherPerson = await createFactorOrgUser(org.org.id, `lti-${nanoid(8)}`, memberRole);
    const started = await startLaunch(org, resourceLinkId);

    // All three get one response: the LTI tool never learns whether a visitor is signed in.
    for (const browser of [null, otherPerson.sessionCookie, await createTestSession(org.admin)]) {
      const launch = await authorize(started, tool.redirectUri, {}, browser);
      expect(launch.action).toBe(tool.redirectUri);
      expect(launch.fields).toEqual({ error: 'login_required', error_description: 'no launch matches the hints', state: launch.params.state });
      expect(launch.fields).not.toHaveProperty('id_token');
    }

    // None of them spent the record.
    const own = await authorize(started, tool.redirectUri);
    expect(decodeJwt(own.fields.id_token).sub).toBe(org.admin.id);
  });

  it('rejects a launch once the installation is disabled or waits for approval, and placing a pending one', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const resourceLinkId = await placeLtiTool(org, tool.installationId);

    for (const values of [{ status: 'disabled' as const }, { status: 'pending' as const }]) {
      const started = await startLaunch(org, resourceLinkId);
      await db.update(serviceAccountsTable).set(values).where(eq(serviceAccountsTable.id, tool.installationId));
      expect((await authorize(started, tool.redirectUri)).fields, values.status).toMatchObject({ error: 'unauthorized_client' });
      await db.update(serviceAccountsTable).set({ status: 'active' }).where(eq(serviceAccountsTable.id, tool.installationId));
    }

    const pending = await installTool(org, 'pending.example.com', null);
    const placed = await call(createLtiResourceLink, {
      path: org.path,
      body: { channelType: 'organization', channelId: org.org.id, installationId: pending.installationId },
      headers: org.headers,
    });
    await expectRejection(placed, 409, 'lti_installation_not_active');
  });

  // Attack: a launch started before the tenant's suspension would carry the person's roles to the LTI tool.
  it('rejects a launch whose tenant was suspended after its start', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const resourceLinkId = await placeLtiTool(org, tool.installationId);

    // Positive control: before the suspension, the launch gets an ID token.
    expect((await authorize(await startLaunch(org, resourceLinkId), tool.redirectUri)).fields).toHaveProperty('id_token');

    const started = await startLaunch(org, resourceLinkId);
    await db.update(tenantsTable).set({ status: 'suspended' }).where(eq(tenantsTable.id, org.org.id));
    invalidateCache.tenant(org.org.id);
    const launch = await authorize(started, tool.redirectUri);
    expect(launch.fields).toMatchObject({ error: 'access_denied' });
    expect(launch.fields).not.toHaveProperty('id_token');
  });

  it('rejects a start by someone who cannot read the channel, and a launch by someone removed since the start', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const resourceLinkId = await placeLtiTool(org, tool.installationId);

    const outsider = await orgWithAdmin();
    const rejected = await call(startLtiLaunch, { path: { ...org.path, ltiResourceLinkId: resourceLinkId }, headers: outsider.headers });
    expect(rejected.response.status).toBe(403);
    expect(await db.select().from(tokensTable).where(eq(tokensTable.kind, 'lti-launch'))).toHaveLength(0);

    // A member who may only read the context launches as a Learner, with no institution role.
    const member = await createFactorOrgUser(org.org.id, `lti-${nanoid(8)}`, memberRole);
    const learner = await authorize(await startLaunch(org, resourceLinkId, member.sessionCookie), tool.redirectUri);
    expect(decodeJwt(learner.fields.id_token)[ltiClaims.roles]).toEqual([lisContextRoles.learner]);

    const started = await startLaunch(org, resourceLinkId, member.sessionCookie);
    await db.delete(membershipsTable).where(and(eq(membershipsTable.userId, member.id), eq(membershipsTable.channelId, org.org.id)));
    const launch = await authorize(started, tool.redirectUri);
    expect(launch.fields).toMatchObject({ error: 'access_denied' });
    expect(launch.fields).not.toHaveProperty('id_token');
  });

  // Attack: a system admin, or a launch started before the audience narrowed, opens a tab outside its audience.
  // The list and the start respond to such a tab as to one that does not exist. An unknown audience opens for nobody.
  it('lists, starts and launches a tab for its audience alone', async () => {
    const org = await orgWithAdmin();
    const tool = await installTool(org, 'peer-review.example.com');
    const resourceLinkId = await placeLtiTool(org, tool.installationId);
    const linkPath = { ...org.path, ltiResourceLinkId: resourceLinkId };
    const query = { channelType: 'organization' as const, channelId: org.org.id };
    const listed = async (headers: Record<string, string>) =>
      dataOf(await call(listLtiResourceLinks, { path: org.path, query, headers })).results.map(({ id }) => id);

    // The tenant rejects a system admin who is no member of it, before any tab is read.
    const systemAdmin = await createSystemAdminUser(`lti-${nanoid(8)}@test.com`);
    const asSystemAdmin = { ...defaultHeaders, Cookie: await createTestSession(systemAdmin) };
    await expectRejection(await call(listLtiResourceLinks, { path: org.path, query, headers: asSystemAdmin }), 403, 'forbidden');
    await expectRejection(await call(startLtiLaunch, { path: linkPath, headers: asSystemAdmin }), 403, 'forbidden');

    const member = await createFactorOrgUser(org.org.id, `lti-${nanoid(8)}`, memberRole);
    const asMember = { ...defaultHeaders, Cookie: member.sessionCookie };
    expect(await listed(asMember)).toEqual([resourceLinkId]);
    const started = await startLaunch(org, resourceLinkId, member.sessionCookie);
    const changed = await call(updateLtiResourceLink, { path: linkPath, body: { audience: 'editors' }, headers: org.headers });
    expect(changed.data).toMatchObject({ id: resourceLinkId, audience: 'editors' });

    expect((await authorize(started, tool.redirectUri)).fields).toMatchObject({ error: 'access_denied' });
    expect(await listed(asMember)).toEqual([]);
    await expectRejection(await call(startLtiLaunch, { path: linkPath, headers: asMember }), 404, 'not_found');
    expect(await listed(org.headers)).toEqual([resourceLinkId]);
    expect((await authorize(await startLaunch(org, resourceLinkId), tool.redirectUri)).fields).toHaveProperty('id_token');

    // An audience outside the list is not stored: no value widens a tab past its editors.
    const widened = db.execute(sql`UPDATE lti_resource_links SET audience = 'everyone' WHERE id = ${resourceLinkId}`);
    await expect(widened).rejects.toMatchObject({ cause: { constraint: 'lti_resource_links_audience_check' } });
  });
});
