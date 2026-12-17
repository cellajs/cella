// review:unreviewed

import { eq } from 'drizzle-orm';
import { getSsoEntry, openLinkToken, sendMagicLink, sendSsoRecoveryLink, ssoCallback, startSso, startSsoFederation } from 'sdk';
import { appConfig, hierarchy } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { exchangeFederationCode } from '#/modules/auth/flows/sso/helpers/federation-client';
import { roleFromClaims } from '#/modules/auth/flows/sso/role-from-claims.app';
import type { RoundTrip } from '#/modules/auth/flows/sso/sso-schema';
import { connectionsTable, type InsertConnectionModel } from '#/modules/connections/connections-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { identitiesTable } from '#/modules/user/identities-db';
import { administersNothing } from '#/permissions/federation-roles';
import { ssoRequiredEmail } from '../../emails';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import {
  cookieChange,
  createTestOrganization,
  createTestUser,
  emailedLink,
  emailsTo,
  enableMFAForUser,
  expectRefusal,
  getUserByEmail,
  grantSystemAdmin,
  insertTestSession,
  insertTestToken,
  linkIdentity,
  waitForEmail,
} from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient } from '../test-client';
import { clearCookieStore, clearDatabase, mockCookieStore, setTestConfig } from '../test-utils';

setTestConfig({ enabledAuthMethods: ['passkey', 'sso'], selfRegistration: false });

// The federation is out of reach: the mock returns the claims a test hands it and echoes `state` and the IdPs the start names.
vi.mock('#/modules/auth/flows/sso/helpers/federation-client', () => ({
  createFederationAuthorizationUrl: vi.fn(async (_federation: unknown, { state, loginHint }: { state: string; loginHint?: string }) => {
    const url = new URL('https://connect.test.surfconext.nl/oidc/authorize');
    url.searchParams.set('state', state);
    if (loginHint) url.searchParams.set('login_hint', loginHint);
    return url;
  }),
  exchangeFederationCode: vi.fn(),
  discoverFederation: vi.fn(),
  forgetFederation: vi.fn(),
}));
// The deployment under test holds no federation client; the registry answers as if it did.
vi.mock('#/modules/auth/core/federations/federations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/modules/auth/core/federations/federations')>();
  return {
    ...actual,
    isFederationConfigured: () => true,
    getFederation: (key: keyof typeof appConfig.federations) => ({
      ...appConfig.federations[key],
      key,
      clientId: 'test.projectcampus.com',
      clientSecret: 'test-secret',
      redirectUri: `${appConfig.apiAuthUrl}/sso/callback`,
      // A new app's config names no federation, so the MFA test's acr comes from here.
      mfaAcr: ['https://refeds.org/profile/mfa'],
    }),
  };
});
// `roleFromClaims` is the app's to fill: a test stands in for an app's mapping, the default stays real.
vi.mock('#/modules/auth/flows/sso/role-from-claims.app', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/modules/auth/flows/sso/role-from-claims.app')>();
  return { ...actual, roleFromClaims: vi.fn(actual.roleFromClaims) };
});
vi.mock('#/modules/auth/core/general/helpers/cookie', async () => (await import('../test-utils')).cookieMock());
vi.mock('#/modules/auth/core/sessions/operations/create-session', async (importOriginal) =>
  (await import('../test-utils')).createSessionMock(importOriginal),
);
vi.mock('#/modules/auth/core/sessions/operations/resolve-session', async (importOriginal) =>
  (await import('../test-utils')).resolveSessionMock(importOriginal),
);

afterEach(async () => {
  await clearDatabase();
  clearCookieStore();
  vi.mocked(exchangeFederationCode).mockReset();
});

const subject = '0dd64f5cf2a23bef04a1e2ec225e76ff3935cece';
const studentEmail = 's.devries@student.hu.nl';
// The role a sign-in gets when `roleFromClaims` answers the most privileged role.
const cappedRole = hierarchy.getRoles('organization').find((role) => administersNothing('organization', role));

/** SURFconext's claims for a Hogeschool Utrecht student, shaped like the test IdP's id_token plus userinfo. */
const claimsOf = (overrides: Record<string, unknown> = {}) => ({
  iss: 'https://connect.test.surfconext.nl',
  sub: subject,
  schac_home_organization: 'hu.nl',
  email: studentEmail,
  given_name: 'Sanne',
  family_name: 'de Vries',
  eduperson_affiliation: ['student', 'member'],
  eduperson_scoped_affiliation: ['student@hu.nl'],
  acr: 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport',
  ...overrides,
});

const seedConnection = async (overrides: Partial<InsertConnectionModel> = {}) => {
  const organization = await createTestOrganization();
  const [connection] = await db
    .insert(connectionsTable)
    .values({
      tenantId: organization.tenantId,
      kind: 'sso',
      federation: 'surfconext',
      name: 'Hogeschool Utrecht',
      claimValues: ['hu.nl', 'student.hu.nl'],
      status: 'active',
      jitProvisioning: true,
      config: { idpEntityIds: ['https://idp.hu.nl/students', 'https://idp.hu.nl/employees'] },
      ...overrides,
    })
    .returning();
  return { organization, connection };
};

const identitiesOf = (userId: string) => db.select().from(identitiesTable).where(eq(identitiesTable.userId, userId));
const membershipsOf = (userId: string) => db.select().from(membershipsTable).where(eq(membershipsTable.userId, userId));

describe('SSO sign-in through an institution', async () => {
  const call = await createAppClient();

  const stateOf = (response: Response) => new URL(response.headers.get('location') ?? 'http://x').searchParams.get('state') ?? '';
  const statePayload = (state: string) => {
    const payload = JSON.parse(mockCookieStore.get('sso-state') ?? '{}') as Record<string, unknown>;
    expect(payload.state).toBe(state);
    return payload;
  };
  const start = (connectionId: string, query: Record<string, string> = {}) =>
    call(startSso, { path: { connectionId }, query, headers: defaultHeaders });
  const finish = async (state: string, claims: Record<string, unknown>) => {
    vi.mocked(exchangeFederationCode, { partial: true }).mockResolvedValueOnce(claims);
    return call(ssoCallback, { query: { state, code: 'the-code', iss: 'https://connect.test.surfconext.nl' }, headers: defaultHeaders });
  };
  const signInThrough = async (connectionId: string, claims: Record<string, unknown> = claimsOf()) =>
    finish(stateOf((await start(connectionId)).response), claims);
  const lastSessionCall = () => vi.mocked(setUserSession).mock.calls.at(-1)?.slice(2);
  /** Recreates the add-identity token that `startSsoAddIdentity` leaves in this browser for the user, and returns the session that asked. */
  const insertAddIdentityToken = async (user: { id: string; email: string }) => {
    const { id: sessionId } = await insertTestSession(user, { expiresInMs: 60 * 60 * 1000 });
    const addIdentityToken = await insertTestToken('sso-add-identity', user, { sessionId, expiresInMs: 10 * 60 * 1000 });
    mockCookieStore.set('sso-add-identity', addIdentityToken.raw);
    return sessionId;
  };
  /** The session the start of the next identity add resolves. */
  const signedInAs = (userId: string, sessionId: string) =>
    vi.mocked(resolveSession, { partial: true, deep: true }).mockResolvedValueOnce({ user: { id: userId }, session: { id: sessionId } });
  const signInWithAddIdentityToken = async (user: { id: string; email: string }) => {
    const sessionId = await insertAddIdentityToken(user);
    signedInAs(user.id, sessionId);
    return sessionId;
  };
  /** A state cookie written by hand, for a round trip no start stores. */
  const storeRoundTrip = (roundTrip: Partial<RoundTrip>) => {
    const state = 'state-written-by-hand';
    const stored = { state, federation: 'surfconext', kind: 'auth', codeVerifier: 'verifier', nonce: 'nonce', ...roundTrip };
    mockCookieStore.set('sso-state', JSON.stringify(stored));
    return state;
  };
  const addIdentityThrough = async (connectionId: string, claims: Record<string, unknown>) =>
    finish(stateOf((await start(connectionId, { kind: 'add-identity' })).response), claims);

  it('tells the entry page what to show, by the connection id alone', async () => {
    const { organization, connection } = await seedConnection();
    const { response, data } = await call(getSsoEntry, { path: { connectionId: connection.id }, headers: defaultHeaders });
    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      id: connection.id,
      status: 'active',
      federation: { key: 'surfconext', name: 'SURFconext' },
      institution: { name: 'Hogeschool Utrecht' },
      organization: { id: organization.id, name: organization.name },
    });

    await expectRefusal(await call(getSsoEntry, { path: { connectionId: generateId() }, headers: defaultHeaders }), 404, 'not_found');
  });

  it("sends the browser to the federation, straight to the institution's IdPs, and stores the round trip", async () => {
    const { connection } = await seedConnection();
    const { response } = await start(connection.id);

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin).toBe('https://connect.test.surfconext.nl');
    expect(location.searchParams.get('login_hint')).toBe('https://idp.hu.nl/students,https://idp.hu.nl/employees');

    const payload = statePayload(stateOf(response));
    expect(payload).toMatchObject({ federation: 'surfconext', kind: 'auth', connectionId: connection.id });
    expect(payload.codeVerifier).toBeTruthy();
    expect(payload.nonce).toBeTruthy();
  });

  it('refuses before the redirect: a connection that is not active, and an unknown one', async () => {
    const pending = await seedConnection({ status: 'pending' });
    await expectRefusal(await start(pending.connection.id), 403, 'sso_not_active', 'pending');

    const disabled = await seedConnection({ status: 'disabled' });
    await expectRefusal(await start(disabled.connection.id), 403, 'sso_not_active', 'disabled');

    await expectRefusal(await start(generateId()), 404, 'not_found', 'unknown');
  });

  it('returns to the path the start was given, and never to a path that resolves to another host', async () => {
    const { connection } = await seedConnection();

    const started = (await start(connection.id, { redirectPath: '/orgs/acme?tab=files' })).response;
    const { response: honored } = await finish(stateOf(started), claimsOf());
    expect(honored.headers.get('location')).toBe(`${appConfig.frontendUrl}/orgs/acme?tab=files`);

    // The callback checks the cookie's path again: dot segments collapse to a scheme-relative path once resolved.
    for (const redirectPath of ['//evil.example', '/..//evil.example']) {
      const { response } = await finish(storeRoundTrip({ redirectPath, connectionId: connection.id }), claimsOf());

      expect(response.status, redirectPath).toBe(302);
      const location = response.headers.get('location') ?? '';
      expect(location, redirectPath).not.toContain('evil.example');
      expect(new URL(location).origin, redirectPath).toBe(new URL(appConfig.frontendUrl).origin);
    }
  });

  it('a first sign-in creates the account, its verified identity and its membership, with the address proven by the institution', async () => {
    const { organization, connection } = await seedConnection();
    const { response } = await signInThrough(connection.id);

    expect(response.status).toBe(302);
    // The response's issuer reaches the exchange, which compares it with the federation's (RFC 9207).
    expect(vi.mocked(exchangeFederationCode).mock.calls.at(-1)?.[1]).toMatchObject({ iss: 'https://connect.test.surfconext.nl' });
    expect(cookieChange(response, 'session')).toBe('set');

    const [user] = await getUserByEmail(studentEmail);
    expect(user).toMatchObject({ name: 'Sanne de Vries', givenName: 'Sanne', familyName: 'de Vries' });

    const [identity] = await identitiesOf(user.id);
    expect(identity).toMatchObject({
      kind: 'sso',
      provider: 'surfconext',
      subject,
      email: studentEmail,
      provenAt: expect.any(String),
      connectionId: connection.id,
    });
    expect(identity.data).toMatchObject({ eduperson_affiliation: ['student', 'member'], acr: claimsOf().acr });

    const [address] = await db.select().from(emailsTable).where(eq(emailsTable.email, studentEmail));
    expect(address).toMatchObject({ userId: user.id, provenAt: expect.any(String), lastProvenVia: 'surfconext' });

    expect(await membershipsOf(user.id)).toMatchObject([{ channelType: 'organization', channelId: organization.id, role: memberRole }]);

    expect(lastSessionCall()).toEqual(['surfconext', 'regular', { connectionId: connection.id }]);
  });

  it('a returning identity signs in without a second account or membership, refreshing its snapshot; it needs no address', async () => {
    const { connection } = await seedConnection();
    await signInThrough(connection.id);
    const [user] = await getUserByEmail(studentEmail);

    const { response } = await signInThrough(connection.id, claimsOf({ email: undefined, eduperson_affiliation: ['employee', 'member'] }));
    expect(response.status).toBe(302);
    expect(cookieChange(response, 'session')).toBe('set');

    expect(await getUserByEmail(studentEmail)).toHaveLength(1);
    const [identity] = await identitiesOf(user.id);
    expect(identity.lastSignInAt).not.toBeNull();
    expect(identity.data).toMatchObject({ eduperson_affiliation: ['employee', 'member'] });
    expect(await membershipsOf(user.id)).toHaveLength(1);
  });

  it('must not start a session stepped up unless the institution asserts MFA within the step-up window', async () => {
    const { connection } = await seedConnection();
    const mfa = 'https://refeds.org/profile/mfa';
    const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;
    const notSteppedUp = ['surfconext', 'regular', { connectionId: connection.id }];

    await signInThrough(connection.id, claimsOf({ auth_time: secondsAgo(60) }));
    expect(lastSessionCall()).toEqual(notSteppedUp);

    // The institution's session skips the login: an MFA without a recent `auth_time` proves no presence now.
    await signInThrough(connection.id, claimsOf({ acr: mfa, auth_time: secondsAgo(3 * 60 * 60) }));
    expect(lastSessionCall()).toEqual(notSteppedUp);
    await signInThrough(connection.id, claimsOf({ acr: mfa }));
    expect(lastSessionCall()).toEqual(notSteppedUp);

    // Positive control: a recent MFA steps the session up, its window counted from the authentication.
    const authTime = secondsAgo(60);
    await signInThrough(connection.id, claimsOf({ acr: mfa, auth_time: authTime }));
    const steppedUpAt = new Date(authTime * 1000).toISOString();
    expect(lastSessionCall()).toEqual(['surfconext', 'regular', { connectionId: connection.id, steppedUpVia: 'sso', steppedUpAt }]);
  });

  it('an account with MFA on is not challenged again when the institution asserted MFA just now', async () => {
    const { connection } = await seedConnection();
    const mfa = 'https://refeds.org/profile/mfa';
    const authTime = Math.floor(Date.now() / 1000) - 60;
    const landing = (response: Response) => new URL(response.headers.get('location') ?? 'http://x').pathname;

    await signInThrough(connection.id);
    const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.subject, subject));
    await enableMFAForUser(identity.userId);
    const sessionsBefore = vi.mocked(setUserSession).mock.calls.length;

    const { response: challenged } = await signInThrough(connection.id);
    expect(landing(challenged)).toBe('/auth/mfa');
    expect(vi.mocked(setUserSession).mock.calls.length).toBe(sessionsBefore);

    const { response: signedIn } = await signInThrough(connection.id, claimsOf({ acr: mfa, auth_time: authTime }));
    expect(landing(signedIn)).not.toBe('/auth/mfa');
    const steppedUpAt = new Date(authTime * 1000).toISOString();
    expect(lastSessionCall()).toEqual(['surfconext', 'regular', { connectionId: connection.id, steppedUpVia: 'sso', steppedUpAt }]);
  });

  // Whoever controls an institution login would otherwise sign in as a system admin without the admin's own factor.
  it('challenges a system admin with MFA on for their own factor, whatever MFA the institution asserts', async () => {
    const { connection } = await seedConnection();
    const assertedMfa = claimsOf({ acr: 'https://refeds.org/profile/mfa', auth_time: Math.floor(Date.now() / 1000) - 60 });

    await signInThrough(connection.id);
    const [identity] = await db.select().from(identitiesTable).where(eq(identitiesTable.subject, subject));
    await enableMFAForUser(identity.userId);
    await grantSystemAdmin({ id: identity.userId });
    const sessionsBefore = vi.mocked(setUserSession).mock.calls.length;

    const { response } = await signInThrough(connection.id, assertedMfa);

    expect(new URL(response.headers.get('location') ?? 'http://x').pathname).toBe('/auth/mfa');
    expect(vi.mocked(setUserSession).mock.calls.length).toBe(sessionsBefore);
  });

  it('refuses an account from an institution the connection does not accept, eduID included', async () => {
    const { connection } = await seedConnection();

    await expectRefusal(
      await signInThrough(connection.id, claimsOf({ schac_home_organization: 'uu.nl' })),
      403,
      'sso_wrong_institution',
      'other institution',
    );
    await expectRefusal(await signInThrough(connection.id, claimsOf({ schac_home_organization: 'eduid.nl' })), 403, 'sso_wrong_institution', 'eduID');
    await expectRefusal(
      await signInThrough(connection.id, claimsOf({ schac_home_organization: undefined })),
      403,
      'sso_wrong_institution',
      'no claim',
    );

    expect(await getUserByEmail(studentEmail)).toHaveLength(0);
  });

  it('a first sign-in needs an address, and refuses one another account holds', async () => {
    const { connection } = await seedConnection();

    await expectRefusal(await signInThrough(connection.id, claimsOf({ email: undefined })), 400, 'sso_email_missing');
    expect(await getUserByEmail(studentEmail)).toHaveLength(0);

    await createTestUser(studentEmail);
    await expectRefusal(await signInThrough(connection.id), 409, 'sso_email_exists');
    expect(await identitiesOf((await getUserByEmail(studentEmail))[0].id)).toHaveLength(0);
  });

  it("must not count a federated address outside the connection's domains as proven", async () => {
    const { connection } = await seedConnection();
    const victim = await createTestOrganization();
    const inviter = await createTestUser('admin@victim.example');
    const foreign = 'ceo@victim.example';
    const { invitation } = await createInvitation({ organization: victim, email: foreign, createdBy: inviter.id });
    const invitee = async (id: string) => (await db.select().from(invitationsTable).where(eq(invitationsTable.id, id)))[0].userId;
    const ledgerOf = (email: string) => db.select().from(emailsTable).where(eq(emailsTable.email, email));

    // A first sign-in is refused, with an offer to prove the inbox by email.
    await expectRefusal(await signInThrough(connection.id, claimsOf({ email: foreign, sub: 'attacker' })), 409, 'sso_email_unproven');
    expect(await getUserByEmail(foreign)).toHaveLength(0);
    expect(JSON.parse(mockCookieStore.get('sso-recovery') ?? '{}')).toEqual({ email: foreign, connectionId: connection.id });

    // A returning identity and an identity add that assert the address later still do not store it.
    await signInThrough(connection.id);
    const [student] = await getUserByEmail(studentEmail);
    expect((await signInThrough(connection.id, claimsOf({ email: foreign }))).response.status).toBe(302);
    const member = await createTestUser('l.jansen@hu.nl');
    await signInWithAddIdentityToken(member);
    expect((await addIdentityThrough(connection.id, claimsOf({ email: foreign, sub: 'lars-subject' }))).response.status).toBe(302);

    expect(await ledgerOf(foreign)).toHaveLength(0);
    expect(await invitee(invitation.id)).toBeNull();

    // Positive control: an address on the connection's domains is proven and claims its invitation.
    const own = 'sanne@hu.nl';
    const { invitation: ownInvitation } = await createInvitation({ organization: victim, email: own, createdBy: inviter.id });
    expect((await signInThrough(connection.id, claimsOf({ email: own }))).response.status).toBe(302);
    expect(await ledgerOf(own)).toMatchObject([{ userId: student.id, lastProvenVia: 'surfconext' }]);
    expect(await invitee(ownInvitation.id)).toBe(student.id);
  });

  it("must not count an address on a subdomain of the connection's domains as proven", async () => {
    const { connection } = await seedConnection();
    const nested = 's.devries@med.hu.nl';

    await expectRefusal(await signInThrough(connection.id, claimsOf({ email: nested })), 409, 'sso_email_unproven');
    expect(await getUserByEmail(nested)).toHaveLength(0);
  });

  it("must not count an address on another institution's domain as proven where one connection serves both", async () => {
    const { connection } = await seedConnection({ claimValues: ['hu.nl', 'uu.nl'] });
    const victim = await createTestOrganization();
    const inviter = await createTestUser('admin@victim.example');
    const email = 'rector@uu.nl';
    const { invitation } = await createInvitation({ organization: victim, email, createdBy: inviter.id });
    const invitee = async () => (await db.select().from(invitationsTable).where(eq(invitationsTable.id, invitation.id)))[0].userId;

    // A first sign-in is refused, and an account that asserts the address later does not get it.
    await expectRefusal(await signInThrough(connection.id, claimsOf({ email, sub: 'attacker' })), 409, 'sso_email_unproven');
    await signInThrough(connection.id, claimsOf({ email: 'sanne@hu.nl' }));
    expect((await signInThrough(connection.id, claimsOf({ email }))).response.status).toBe(302);
    expect(await db.select().from(emailsTable).where(eq(emailsTable.email, email))).toHaveLength(0);
    expect(await invitee()).toBeNull();

    // Positive control: the institution whose domain it is.
    const owner = claimsOf({ email, sub: 'rector', schac_home_organization: 'uu.nl' });
    expect((await signInThrough(connection.id, owner)).response.status).toBe(302);
    expect(await invitee()).toBe((await getUserByEmail(email))[0].id);
  });

  it('must not provision a membership through an invitation elsewhere when the connection does not provision just in time', async () => {
    const { connection } = await seedConnection({ jitProvisioning: false });
    const elsewhere = await createTestOrganization();
    const inviter = await createTestUser('admin@elsewhere.example');
    await createInvitation({ organization: elsewhere, email: studentEmail, createdBy: inviter.id });

    // An invitation elsewhere admits the account, not a membership of this tenant's organization.
    expect((await signInThrough(connection.id)).response.status).toBe(302);
    const [user] = await getUserByEmail(studentEmail);
    expect(await membershipsOf(user.id)).toHaveLength(0);
  });

  it("must not seat an institution's people past the tenant's member limit, on a sign-in or an identity add", async () => {
    const { organization, connection } = await seedConnection();
    await db
      .update(tenantsTable)
      .set({ restrictions: { quotas: { user: 1 } } })
      .where(eq(tenantsTable.id, organization.tenantId));
    await signInThrough(connection.id);
    const [first] = await getUserByEmail(studentEmail);
    expect(await membershipsOf(first.id)).toHaveLength(1);

    const second = 'j.bakker@hu.nl';
    expect((await signInThrough(connection.id, claimsOf({ sub: 'second-subject', email: second }))).response.status).toBe(302);
    const [secondUser] = await getUserByEmail(second);
    expect(await membershipsOf(secondUser.id)).toHaveLength(0);

    const user = await createTestUser('l.jansen@hu.nl');
    await signInWithAddIdentityToken(user);
    expect((await addIdentityThrough(connection.id, claimsOf({ email: user.email, sub: 'lars-subject' }))).response.status).toBe(302);
    expect(await identitiesOf(user.id)).toHaveLength(1);
    expect(await membershipsOf(user.id)).toHaveLength(0);
  });

  // Attack: an app's mapping answers an elevated role, and the sign-in gets the highest role that administers nothing.
  it('the role of a granted membership comes from the role seam, which reads every claim of the sign-in, at most one that administers nothing', async () => {
    const { organization, connection } = await seedConnection();
    const claims = claimsOf({ eduperson_affiliation: ['employee', 'member'] });
    vi.mocked(roleFromClaims).mockReturnValueOnce(adminRole);

    expect((await signInThrough(connection.id, claims)).response.status).toBe(302);

    const [user] = await getUserByEmail(studentEmail);
    expect(await membershipsOf(user.id)).toMatchObject([{ channelId: organization.id, role: cappedRole }]);
    expect(vi.mocked(roleFromClaims).mock.calls.at(-1)?.[0]).toMatchObject({
      federation: 'surfconext',
      connection: { id: connection.id },
      claims: { eduperson_affiliation: ['employee', 'member'] },
    });

    const asked = vi.mocked(roleFromClaims).mock.calls.length;
    expect((await signInThrough(connection.id, claimsOf())).response.status).toBe(302);
    expect(vi.mocked(roleFromClaims).mock.calls).toHaveLength(asked);
    expect(await membershipsOf(user.id)).toMatchObject([{ role: cappedRole }]);
  });

  it('with provisioning off, only an invited address gets an account, and the invitation keeps its role', async () => {
    const { organization, connection } = await seedConnection({ jitProvisioning: false });

    await expectRefusal(await signInThrough(connection.id), 403, 'sign_up_restricted');
    expect(await getUserByEmail(studentEmail)).toHaveLength(0);

    const inviter = await createTestUser('teacher@hu.nl');
    const { invitation } = await createInvitation({ organization, email: studentEmail, createdBy: inviter.id, role: adminRole });

    const { response } = await signInThrough(connection.id);
    expect(response.status).toBe(302);
    const [user] = await getUserByEmail(studentEmail);

    // The sign-in binds the invitation to the new account and creates no membership of its own.
    const [bound] = await db.select().from(invitationsTable).where(eq(invitationsTable.id, invitation.id));
    expect(bound.userId).toBe(user.id);
    expect(await membershipsOf(user.id)).toHaveLength(0);
  });

  it('a start at the federation itself resolves the connection from the asserted institution', async () => {
    const { connection } = await seedConnection();

    const { response: started } = await call(startSsoFederation, { path: { federation: 'surfconext' }, query: {}, headers: defaultHeaders });
    expect(started.status).toBe(302);
    expect(new URL(started.headers.get('location') ?? '').searchParams.get('login_hint')).toBeNull();
    const state = stateOf(started);
    expect(statePayload(state).connectionId).toBeUndefined();

    const { response } = await finish(state, claimsOf());
    expect(response.status).toBe(302);
    const [user] = await getUserByEmail(studentEmail);
    expect((await identitiesOf(user.id))[0].connectionId).toBe(connection.id);

    const { response: unconnected } = await call(startSsoFederation, { path: { federation: 'surfconext' }, query: {}, headers: defaultHeaders });
    await expectRefusal(
      await finish(stateOf(unconnected), claimsOf({ schac_home_organization: 'uu.nl', email: 'x@uu.nl' })),
      403,
      'sso_wrong_institution',
    );

    await expectRefusal(await call(startSsoFederation, { path: { federation: 'nowhere' }, query: {}, headers: defaultHeaders }), 404, 'not_found');
  });

  describe('adding an identity: the institution account of a signed-in user', () => {
    it('links the identity, proves the asserted address and grants membership in the institution’s organization', async () => {
      const { organization, connection } = await seedConnection();
      const user = await createTestUser('l.jansen@hu.nl');
      await signInWithAddIdentityToken(user);

      const started = (await start(connection.id, { kind: 'add-identity' })).response;
      expect(started.status).toBe(302);
      const { response } = await finish(stateOf(started), claimsOf({ email: 'lars@student.hu.nl', sub: 'lars-subject' }));

      expect(response.status).toBe(302);
      expect(cookieChange(response, 'session')).toBe('set');
      expect(await identitiesOf(user.id)).toMatchObject([
        { kind: 'sso', provider: 'surfconext', subject: 'lars-subject', provenAt: expect.any(String), connectionId: connection.id },
      ]);
      // The institution operates the mailboxes on its domains: the address joins the account's ledger.
      expect(await db.select().from(emailsTable).where(eq(emailsTable.email, 'lars@student.hu.nl'))).toMatchObject([
        { userId: user.id, lastProvenVia: 'surfconext' },
      ]);
      expect(await membershipsOf(user.id)).toMatchObject([{ channelId: organization.id, role: memberRole }]);
      expect(lastSessionCall()).toEqual(['surfconext', 'regular', { connectionId: connection.id }]);
      await waitForEmail(() => expect(emailsTo(user.email).map(({ statics }) => statics.details)).toContainEqual({ provider: connection.name }));
    });

    it('must not provision a membership through an identity add when the connection does not provision just in time', async () => {
      const { connection } = await seedConnection({ jitProvisioning: false });
      const user = await createTestUser('l.jansen@hu.nl');
      await signInWithAddIdentityToken(user);

      expect((await addIdentityThrough(connection.id, claimsOf({ email: 'l.jansen@hu.nl', sub: 'lars-subject' }))).response.status).toBe(302);
      expect(await identitiesOf(user.id)).toMatchObject([{ kind: 'sso', subject: 'lars-subject', connectionId: connection.id }]);
      expect(await membershipsOf(user.id)).toHaveLength(0);
    });

    it('grants the membership of an identity add with the role the seam gives, at most one that administers nothing', async () => {
      const { organization, connection } = await seedConnection();
      const user = await createTestUser('l.jansen@hu.nl');
      await signInWithAddIdentityToken(user);
      vi.mocked(roleFromClaims).mockReturnValueOnce(adminRole);

      const started = (await start(connection.id, { kind: 'add-identity' })).response;
      expect((await finish(stateOf(started), claimsOf({ email: 'l.jansen@hu.nl' }))).response.status).toBe(302);

      expect(await membershipsOf(user.id)).toMatchObject([{ channelId: organization.id, role: cappedRole }]);
    });

    it('refuses an institution account that belongs to another user, and an identity add without an add-identity token', async () => {
      const { connection } = await seedConnection();
      const holder = await createTestUser('holder@hu.nl');
      await linkIdentity(holder, { kind: 'sso', provider: 'surfconext', subject, connectionId: connection.id });

      const user = await createTestUser('l.jansen@hu.nl');
      await signInWithAddIdentityToken(user);
      const started = (await start(connection.id, { kind: 'add-identity' })).response;
      await expectRefusal(await finish(stateOf(started), claimsOf()), 409, 'sso_conflict');
      expect(await identitiesOf(user.id)).toHaveLength(0);

      expect((await start(connection.id, { kind: 'add-identity' })).response.status).toBe(401);
    });

    it('must not add an institution identity via an add-identity token whose session has ended', async () => {
      const { connection } = await seedConnection();
      const user = await createTestUser('l.jansen@hu.nl');
      const sessionId = await signInWithAddIdentityToken(user);
      const started = (await start(connection.id, { kind: 'add-identity' })).response;

      // Signed out, or revoked from another device, while the federation's page stayed open in this browser.
      await db
        .update(sessionsTable)
        .set({ revokedAt: new Date().toISOString(), revocationReason: 'other_session' })
        .where(eq(sessionsTable.id, sessionId));
      await expectRefusal(await finish(stateOf(started), claimsOf()), 401, 'sso-add-identity_not_found');
      expect(await identitiesOf(user.id)).toHaveLength(0);
      expect(await db.select().from(tokensTable).where(eq(tokensTable.kind, 'sso-add-identity'))).toHaveLength(0);

      // A new add-identity token of an active session adds the identity (positive control).
      await signInWithAddIdentityToken(user);
      expect((await addIdentityThrough(connection.id, claimsOf())).response.status).toBe(302);
      expect(await identitiesOf(user.id)).toHaveLength(1);
    });

    it('starts an identity add only with the add-identity token of the signed-in session, and keeps the user out of the state cookie', async () => {
      const { connection } = await seedConnection();
      const user = await createTestUser('l.jansen@hu.nl');
      const other = await createTestUser('other-account@hu.nl');
      const startAddIdentity = async () => (await start(connection.id, { kind: 'add-identity' })).response;

      signedInAs(user.id, await insertAddIdentityToken(other));
      expect((await startAddIdentity()).status, "another user's add-identity token").toBe(401);

      const ownSession = await insertAddIdentityToken(user);
      signedInAs(user.id, 'another-of-their-sessions');
      expect((await startAddIdentity()).status, 'own add-identity token, asked by another session').toBe(401);

      signedInAs(user.id, ownSession);
      const started = await startAddIdentity();
      expect(started.status).toBe(302);
      expect(statePayload(stateOf(started))).toEqual({
        state: expect.any(String),
        federation: 'surfconext',
        kind: 'add-identity',
        codeVerifier: expect.any(String),
        nonce: expect.any(String),
        connectionId: connection.id,
      });
    });

    it("sends a federation's refusal of an identity add back to the account page, with the error to show", async () => {
      const denied = () =>
        call(ssoCallback, {
          query: { state: storeRoundTrip({ kind: 'add-identity' }), error: 'access_denied', error_description: 'User denied access' },
          headers: defaultHeaders,
        });

      // In test mode the refusal answers JSON, like every other error.
      await expectRefusal(await denied(), 400, 'sso_failed');

      const testMode = appConfig.mode;
      onTestFinished(() => {
        Reflect.set(appConfig, 'mode', testMode);
      });
      Reflect.set(appConfig, 'mode', 'development');
      const { response } = await denied();
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(`${appConfig.frontendUrl}/account?error=sso_failed&severity=error`);
    });
  });

  describe('recovery: the asserted address already has an account', () => {
    beforeAll(() => setTestConfig({ enabledAuthMethods: ['passkey', 'magic', 'sso'] }));
    afterAll(() => setTestConfig({ enabledAuthMethods: ['passkey', 'sso'] }));

    const recover = () => call(sendSsoRecoveryLink, { headers: defaultHeaders });
    const magicTokensOf = (userId: string) => db.select().from(tokensTable).where(eq(tokensTable.userId, userId));
    const requireSso = (tenantId: string) =>
      db
        .update(tenantsTable)
        .set({ authMethods: ['surfconext'] as never })
        .where(eq(tenantsTable.id, tenantId));

    it('offers one sign-in link to that address, which returns to add the institution identity', async () => {
      const { connection } = await seedConnection();
      const user = await createTestUser(studentEmail);

      // Nothing to recover from before a sign-in at the institution collided.
      await expectRefusal(await recover(), 401, 'sso_recovery_expired');

      await expectRefusal(await signInThrough(connection.id), 409, 'sso_email_exists');
      const sent = await recover();

      expect(sent.response.status).toBe(200);
      expect(sent.data).toEqual({ email: studentEmail });
      expect(await magicTokensOf(user.id)).toMatchObject([
        { kind: 'magic', email: studentEmail, redirectPath: `/account?addIdentity=${connection.id}#authentication` },
      ]);

      // Spent by asking: another link takes another sign-in at the institution.
      await expectRefusal(await recover(), 401, 'sso_recovery_expired');
      expect(await magicTokensOf(user.id)).toHaveLength(1);
    });

    it('signs up a first sign-in whose address the institution does not prove, only where the connection takes new people in', async () => {
      const { connection } = await seedConnection({ jitProvisioning: false });
      const personal = 'sanne@personal.example';
      const askForLink = async () => {
        await expectRefusal(await signInThrough(connection.id, claimsOf({ email: personal })), 409, 'sso_email_unproven');
        expect((await recover()).response.status).toBe(200);
      };

      // Registration is closed and nothing admits the address: the answer is the same, and no link goes out.
      await askForLink();
      expect(await db.select().from(tokensTable).where(eq(tokensTable.email, personal))).toHaveLength(0);

      await db.update(connectionsTable).set({ jitProvisioning: true }).where(eq(connectionsTable.id, connection.id));
      await askForLink();
      const { token } = emailedLink('magicLinkUrl', personal);
      const { response } = await call(openLinkToken, { path: { kind: 'magic', token }, headers: defaultHeaders });

      // The click proves the inbox and creates the account, which returns to add the institution identity.
      expect(response.headers.get('location')).toBe(`${appConfig.frontendUrl}/account?addIdentity=${connection.id}#authentication`);
      expect(await getUserByEmail(personal)).toHaveLength(1);
    });

    it('keeps the offer while magic links are switched off', async () => {
      const { connection } = await seedConnection();
      await createTestUser(studentEmail);
      await expectRefusal(await signInThrough(connection.id), 409, 'sso_email_exists');

      setTestConfig({ enabledAuthMethods: ['passkey', 'sso'] });
      await expectRefusal(await recover(), 400, 'forbidden_auth_method');
      setTestConfig({ enabledAuthMethods: ['passkey', 'magic', 'sso'] });

      expect((await recover()).response.status).toBe(200);
    });

    it('recovers an account whose identifier at the institution changed, even where the tenant requires SSO', async () => {
      const { organization, connection } = await seedConnection();
      const user = await createTestUser(studentEmail);
      await linkIdentity(user, { kind: 'sso', provider: 'surfconext', subject: 'the-subject-before', connectionId: connection.id });
      await db.update(emailsTable).set({ lastProvenVia: 'surfconext' }).where(eq(emailsTable.email, studentEmail));
      await requireSso(organization.tenantId);

      // The institution proved the address and its tenant excludes magic links: a request mints no magic link.
      expect((await call(sendMagicLink, { body: { email: studentEmail }, headers: defaultHeaders })).response.status).toBe(204);
      expect(await magicTokensOf(user.id)).toHaveLength(0);

      // A new subject collides with the person's own account, and that sign-in earns the recovery link.
      await expectRefusal(await signInThrough(connection.id), 409, 'sso_email_exists');
      expect((await recover()).response.status).toBe(200);
      expect(await magicTokensOf(user.id)).toMatchObject([{ kind: 'magic', email: studentEmail }]);
    });

    // Bug: the recovery link proved the address by its mailbox, and no later sign-in at the institution took that back.
    it('refuses magic links again once the recovered person adds the identity or signs in at the institution', async () => {
      const { organization, connection } = await seedConnection();
      const user = await createTestUser(studentEmail);
      await linkIdentity(user, { kind: 'sso', provider: 'surfconext', subject: 'the-subject-before', connectionId: connection.id });
      await db.update(emailsTable).set({ lastProvenVia: 'surfconext' }).where(eq(emailsTable.email, studentEmail));
      await requireSso(organization.tenantId);

      await expectRefusal(await signInThrough(connection.id), 409, 'sso_email_exists');
      await recover();
      const { token } = emailedLink('magicLinkUrl', studentEmail);
      const opened = await call(openLinkToken, { path: { kind: 'magic', token }, headers: defaultHeaders });
      expect(opened.response.headers.get('location')).toBe(`${appConfig.frontendUrl}/account?addIdentity=${connection.id}#authentication`);

      const pointersSent = () => emailsTo(studentEmail).filter(({ template }) => template === ssoRequiredEmail).length;
      const expectRefused = async (times: number) => {
        expect((await call(sendMagicLink, { body: { email: studentEmail }, headers: defaultHeaders })).response.status).toBe(204);
        await waitForEmail(() => expect(pointersSent()).toBe(times));
      };

      await signInWithAddIdentityToken(user);
      expect((await addIdentityThrough(connection.id, claimsOf())).response.status).toBe(302);
      await expectRefused(1);

      await db.update(emailsTable).set({ lastProvenVia: 'magic' }).where(eq(emailsTable.email, studentEmail));
      expect((await signInThrough(connection.id)).response.status).toBe(302);
      await expectRefused(2);
    });

    it('does not lift the policy for a sign-in through another institution', async () => {
      const { organization, connection } = await seedConnection();
      const other = await seedConnection({ name: 'Universiteit Utrecht', claimValues: ['uu.nl'] });
      const user = await createTestUser(studentEmail);
      await linkIdentity(user, { kind: 'sso', provider: 'surfconext', subject: 'the-subject-before', connectionId: connection.id });
      await db.update(emailsTable).set({ lastProvenVia: 'surfconext' }).where(eq(emailsTable.email, studentEmail));
      await requireSso(organization.tenantId);

      // Another connected institution asserts the same address, outside its own domains.
      const refused = await signInThrough(other.connection.id, claimsOf({ sub: 'someone-at-uu', schac_home_organization: 'uu.nl' }));
      await expectRefusal(refused, 409, 'sso_email_unproven');

      await expectRefusal(await recover(), 403, 'sso_required');
      expect(await magicTokensOf(user.id)).toHaveLength(0);
    });
  });
});
