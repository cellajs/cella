// review status:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { assumeMembersReadPeople } from '../members-read-people';

/** Addresses compare lower case: a generated local part must be too. */
const suffix = () => nanoid(6).toLowerCase();

import {
  acceptInvitation,
  catchUpMyStream,
  getAuthHealth,
  getMyAuth,
  getOrganization,
  getRedeemedLink,
  listMyMemberships,
  listUsers,
  openLinkToken,
  sendMagicLink,
  updateTenant,
} from 'sdk';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { recordDevice } from '#/modules/auth/core/devices/operations/record-device';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { connectionsTable, type InsertConnectionModel } from '#/modules/connections/connections-db';
import { organizationTopic, streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import type { StreamCatchupResponse } from '#/schemas';
import { magicLinkEmail, ssoRequiredEmail } from '../../emails';
import { defaultHeaders, memberRole } from '../fixtures';
import {
  authCookie,
  CookieJar,
  createOrganizationAdminUser,
  createSystemAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  emailedLink,
  emailsTo,
  expectRefusal,
  insertOrgMembership,
  insertTestSession,
  linkIdentity,
} from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { asSession, cancelOpenStreams, expectClosedWith, openStream } from '../security/session-helpers';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

setTestConfig({ enabledAuthMethods: ['passkey', 'magic', 'sso'] });

assumeMembersReadPeople();

vi.mock('#/modules/auth/core/federations/federations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/modules/auth/core/federations/federations')>()),
  isFederationConfigured: () => true,
}));

afterEach(async () => {
  await cancelOpenStreams();
  await clearDatabase();
});

/** A tenant, its organization and an institution connection; `authMethods` is the tenant's sign-in policy. */
const seed = async (overrides: Partial<InsertConnectionModel> = {}, authMethods: string[] = []) => {
  const organization = await createTestOrganization();
  const [connection] = await db
    .insert(connectionsTable)
    .values({
      tenantId: organization.tenantId,
      kind: 'sso',
      federation: 'surfconext',
      name: 'Hogeschool Utrecht',
      claimValues: ['hu.nl'],
      status: 'active',
      config: { idpEntityIds: ['https://idp.hu.nl/students'] },
      ...overrides,
    })
    .returning();
  await setPolicy(organization.tenantId, authMethods);
  return { organization, connection };
};

const setPolicy = async (tenantId: string, authMethods: string[]) => {
  await db
    .update(tenantsTable)
    .set({ authMethods: authMethods as never })
    .where(eq(tenantsTable.id, tenantId));
  invalidateCache.tenant(tenantId);
};

describe("the tenant's sign-in policy", async () => {
  const call = await createAppClient();

  it('binds a member who holds an identity through the connection, in whatever way they signed in; leaves externals alone', async () => {
    const { organization, connection } = await seed({}, ['surfconext']);
    const path = { tenantId: organization.tenantId, organizationId: organization.id };

    const student = await createOrganizationAdminUser(`student-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);
    await linkIdentity(student, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });

    const viaMagic = await call(getOrganization, {
      path,
      headers: { ...defaultHeaders, Cookie: await createTestSession(student, { authMethod: 'magic' }) },
    });
    await expectRefusal(viaMagic, 403, 'sso_required');
    expect(viaMagic.error).toMatchObject({ connectionId: connection.id, entryPath: `/auth/sso/${connection.id}` });

    const viaSso = await call(getOrganization, {
      path,
      headers: { ...defaultHeaders, Cookie: await createTestSession(student, { authMethod: 'surfconext', connectionId: connection.id }) },
    });
    expect(viaSso.response.status).toBe(200);

    const coach = await createOrganizationAdminUser(`coach-${suffix()}@company.example`, organization.id, memberRole, organization.tenantId);
    const external = await call(getOrganization, {
      path,
      headers: { ...defaultHeaders, Cookie: await createTestSession(coach, { authMethod: 'magic' }) },
    });
    expect(external.response.status).toBe(200);

    await setPolicy(organization.tenantId, []);
    const unpoliced = await call(getOrganization, {
      path,
      headers: { ...defaultHeaders, Cookie: await createTestSession(student, { authMethod: 'magic' }) },
    });
    expect(unpoliced.response.status).toBe(200);
  });

  it('must refuse a member of an SSO-only tenant who signs in through another connection', async () => {
    const { organization, connection } = await seed({}, ['surfconext']);
    const other = await seed({ name: 'Universiteit Utrecht', claimValues: ['uu.nl'], config: { idpEntityIds: ['https://idp.uu.nl'] } });
    const path = { tenantId: organization.tenantId, organizationId: organization.id };

    // Offboarded at the tenant's institution, the member also holds an account at another connected institution.
    const member = await createOrganizationAdminUser(`member-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);
    await linkIdentity(member, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    await linkIdentity(member, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: other.connection.id });
    const signedIn = async (connectionId?: string) =>
      call(getOrganization, {
        path,
        headers: { ...defaultHeaders, Cookie: await createTestSession(member, { authMethod: 'surfconext', connectionId }) },
      });

    const elsewhere = await signedIn(other.connection.id);
    await expectRefusal(elsewhere, 403, 'sso_required');
    expect(elsewhere.error).toMatchObject({ connectionId: connection.id });
    // A session that recorded no connection proves none either.
    await expectRefusal(await signedIn(), 403, 'sso_required');

    // Positive control: through the tenant's own connection.
    expect((await signedIn(connection.id)).response.status).toBe(200);
  });

  it("shows a session the policy refuses none of the tenant's people on a user-level route", async () => {
    const { organization, connection } = await seed({}, ['surfconext']);
    const student = await createOrganizationAdminUser(`student-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);
    await linkIdentity(student, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    const colleague = await createOrganizationAdminUser(`colleague-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);

    const listed = async (session: Parameters<typeof createTestSession>[1]) => {
      const { data } = await call(listUsers, { headers: { ...defaultHeaders, Cookie: await createTestSession(student, session) } });
      return (data as { results: { id: string }[] }).results.map(({ id }) => id);
    };

    expect(await listed({ authMethod: 'magic' })).not.toContain(colleague.id);
    // Positive control: through the tenant's own connection.
    expect(await listed({ authMethod: 'surfconext', connectionId: connection.id })).toContain(colleague.id);
  });

  it("must not register a session the policy refuses on the tenant's stream topics or catchup", async () => {
    const { organization, connection } = await seed({}, ['surfconext']);
    const student = await createOrganizationAdminUser(`student-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);
    await linkIdentity(student, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });

    const streamOn = async (opts: Parameters<typeof insertTestSession>[1]) => {
      const { id, cookie } = await insertTestSession(student, opts);
      const session = asSession(id, cookie);
      await openStream(student.id, session);
      const registered = streamSubscriberManager.getByTopic(organizationTopic(organization.id)).some((s) => s.sessionId === id);
      const { data } = await call(catchUpMyStream, { body: { views: [] }, headers: session.headers });
      return { registered, inCatchup: organization.id in (data as StreamCatchupResponse).organizations };
    };

    // REST answers a passkey session `sso_required`: the stream must hand it nothing of the tenant either.
    expect(await streamOn({ authMethod: 'passkey' })).toEqual({ registered: false, inCatchup: false });
    // Positive control: through the tenant's own connection.
    expect(await streamOn({ authMethod: 'surfconext', connectionId: connection.id })).toEqual({ registered: true, inCatchup: true });
  });

  it("closes a stream open on the tenant's topics when the tenant comes to require its institution", async () => {
    const { organization, connection } = await seed();
    const student = await createOrganizationAdminUser(`student-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);
    await linkIdentity(student, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    const admin = await createSystemAdminUser(`admin-${suffix()}@test.com`);

    const { id, cookie } = await insertTestSession(student, { authMethod: 'passkey' });
    const stream = await openStream(student.id, asSession(id, cookie));
    expect(streamSubscriberManager.getByTopic(organizationTopic(organization.id)).some((s) => s.sessionId === id)).toBe(true);

    const updated = await call(updateTenant, {
      path: { tenantId: organization.tenantId },
      // A new app's SDK names no federation: the test setup adds `surfconext` at run time.
      body: { authMethods: ['surfconext'] as never },
      headers: { ...defaultHeaders, Cookie: await createTestSession(admin) },
    });
    expect(updated.response.status).toBe(200);
    await expectClosedWith(stream, 'access_changed');
  });

  it("must not list the tenant's memberships to a session the policy refuses, which still reads its institution on the account page", async () => {
    const { organization, connection } = await seed({}, ['surfconext']);
    const student = await createOrganizationAdminUser(`student-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);
    await linkIdentity(student, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });

    const listed = async (session: Parameters<typeof createTestSession>[1]) =>
      (await call(listMyMemberships, { headers: { ...defaultHeaders, Cookie: await createTestSession(student, session) } })).data;

    expect(await listed({ authMethod: 'passkey' })).toMatchObject({ results: [], totalSize: 0 });

    // Read before the federation session below exists: a new app's session schema names no federation.
    const account = await call(getMyAuth, { headers: { ...defaultHeaders, Cookie: await createTestSession(student, { authMethod: 'passkey' }) } });
    const institutions = (account.data as { institutions: { connectionId: string }[] }).institutions;
    expect(institutions.map(({ connectionId }) => connectionId)).toEqual([connection.id]);

    // Positive control: through the tenant's own connection.
    expect(await listed({ authMethod: 'surfconext', connectionId: connection.id })).toMatchObject({
      results: [{ organizationId: organization.id }],
    });
  });

  it('must not seat a person by an invitation while the policy refuses their sign-in', async () => {
    const { organization, connection } = await seed({}, ['surfconext']);
    const email = `invitee-${suffix()}@hu.nl`;
    const invitee = await createTestUser(email);
    await linkIdentity(invitee, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    const { inactiveMembership } = await createInvitation({ organization, email, userId: invitee.id });

    const accept = async (session: Parameters<typeof createTestSession>[1]) =>
      call(acceptInvitation, {
        path: { invitationId: inactiveMembership.id },
        headers: { ...defaultHeaders, Cookie: await createTestSession(invitee, session) },
      });

    const refused = await accept({ authMethod: 'passkey' });
    await expectRefusal(refused, 403, 'sso_required');
    expect(refused.error).toMatchObject({ connectionId: connection.id });
    // Positive control: through the tenant's own connection.
    expect((await accept({ authMethod: 'surfconext', connectionId: connection.id })).response.status).toBe(200);
  });

  it('emails no magic link to an address the institution proved while the tenant excludes magic links', async () => {
    const { organization, connection } = await seed({}, ['surfconext']);
    const email = `l.jansen-${suffix()}@hu.nl`;
    const user = await createTestUser(email);
    await linkIdentity(user, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    await db.update(emailsTable).set({ lastProvenVia: 'surfconext' }).where(eq(emailsTable.email, email));

    // Any browser gets the answer every address gets: the inbox learns where to sign in.
    expect((await call(sendMagicLink, { body: { email }, headers: defaultHeaders })).response.status).toBe(204);
    await vi.waitFor(() =>
      expect(emailsTo(email)).toMatchObject([
        {
          template: ssoRequiredEmail,
          statics: { institution: 'Hogeschool Utrecht', entryUrl: `${appConfig.frontendUrl}/auth/sso/${connection.id}` },
        },
      ]),
    );
    expect(await db.select().from(tokensTable).where(eq(tokensTable.userId, user.id))).toHaveLength(0);

    // A browser that signed in to the account knows the account exists and gets the refusal directly.
    const deviceId = nanoid(24);
    await recordDevice(user.id, deviceId);
    const ownBrowser = { ...defaultHeaders, Cookie: authCookie('device-id', deviceId, 400 * 24 * 60 * 60) };
    const refused = await call(sendMagicLink, { body: { email }, headers: ownBrowser });
    await expectRefusal(refused, 403, 'sso_required');
    expect(refused.error).toMatchObject({ connectionId: connection.id });

    await setPolicy(organization.tenantId, []);
    expect((await call(sendMagicLink, { body: { email }, headers: defaultHeaders })).response.status).toBe(204);
  });

  // Bug: a suspended tenant's policy still refused the magic link, which kept the person from their other tenants.
  it("lets an address governed by a suspended tenant sign in by magic link to the person's other tenants", async () => {
    const { organization: governing, connection } = await seed({}, ['surfconext']);
    const other = await createTestOrganization();
    const email = `l.jansen-${suffix()}@hu.nl`;
    const user = await createOrganizationAdminUser(email, governing.id, memberRole, governing.tenantId);
    await insertOrgMembership(user.id, other, { role: memberRole, displayOrder: 2 });
    await linkIdentity(user, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    await db.update(emailsTable).set({ lastProvenVia: 'surfconext' }).where(eq(emailsTable.email, email));
    const setStatus = async (status: 'active' | 'suspended') => {
      await db.update(tenantsTable).set({ status }).where(eq(tenantsTable.id, governing.tenantId));
      invalidateCache.tenant(governing.tenantId);
    };

    await setStatus('suspended');
    const browser = new CookieJar();
    const requested = await call(sendMagicLink, { body: { email }, headers: defaultHeaders });
    expect(requested.response.status).toBe(204);
    browser.absorb(requested.response);
    await vi.waitFor(() => expect(emailsTo(email)).toMatchObject([{ template: magicLinkEmail }]));
    const { token } = emailedLink('magicLinkUrl', email);

    // The restored policy is checked before the link signs in, which proves the address by its mailbox.
    await setStatus('active');
    const deviceId = nanoid(24);
    await recordDevice(user.id, deviceId);
    const ownBrowser = { ...defaultHeaders, Cookie: authCookie('device-id', deviceId, 400 * 24 * 60 * 60) };
    await expectRefusal(await call(sendMagicLink, { body: { email }, headers: ownBrowser }), 403, 'sso_required');

    await setStatus('suspended');
    const signedIn = await call(openLinkToken, { path: { kind: 'magic', token }, headers: { ...defaultHeaders, Cookie: browser.header() } });
    expect(signedIn.response.status).toBe(302);
    browser.absorb(signedIn.response);
    const { data } = await call(listMyMemberships, { headers: { ...defaultHeaders, Cookie: browser.header() } });
    expect(data).toMatchObject({ results: [{ organizationId: other.id }], totalSize: 1 });
  });
});

describe('what the sign-in surfaces read', async () => {
  const call = await createAppClient();

  it('lists the federations with a connected institution for the generic entrance', async () => {
    await seed();
    const { data } = await call(getAuthHealth, { headers: defaultHeaders });
    expect((data as { federations: { key: string; name: string }[] }).federations).toContainEqual({ key: 'surfconext', name: 'SURFconext' });
  });

  it("names the invited organization's institution on the invitation data", async () => {
    const { organization, connection } = await seed();
    const inviter = await createTestUser(`teacher-${suffix()}@hu.nl`);
    const { token, invitationCookie } = await createInvitation({
      organization,
      email: `s.devries-${suffix()}@student.hu.nl`,
      createdBy: inviter.id,
      token: 'invoked',
    });

    const { data } = await call(getRedeemedLink, {
      path: { kind: 'invitation', id: token.id },
      headers: { ...defaultHeaders, Cookie: invitationCookie },
    });
    expect((data as { ssoConnectionId?: string }).ssoConnectionId).toBe(connection.id);
  });

  it("lists the institutions of the user's organizations on the account page, with every identity the account holds there", async () => {
    const { organization, connection } = await seed();
    const user = await createOrganizationAdminUser(`member-${suffix()}@hu.nl`, organization.id, memberRole, organization.tenantId);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };

    const before = await call(getMyAuth, { headers });
    expect((before.data as { institutions: unknown[] }).institutions).toEqual([
      { connectionId: connection.id, name: 'Hogeschool Utrecht', federation: { key: 'surfconext', name: 'SURFconext' }, identities: [] },
    ]);

    // A second account at the same institution is listed too: one somebody else connected stays visible to the holder.
    const own = await linkIdentity(user, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    const second = await linkIdentity(user, { kind: 'sso', provider: 'surfconext', subject: `sub-${nanoid(6)}`, connectionId: connection.id });
    const after = await call(getMyAuth, { headers });
    const [institution] = (after.data as { institutions: { identities: { id: string }[] }[] }).institutions;
    expect(institution.identities.map(({ id }) => id).sort()).toEqual([own.id, second.id].sort());
  });
});
