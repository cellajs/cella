// review:unreviewed

import { and, count, eq, isNull } from 'drizzle-orm';
import {
  acceptInvitationToken,
  batchCreateOrganizations,
  confirmInvitationAddress,
  createDemo,
  createTotp,
  getMe,
  getOrganization,
  getPublicCounts,
  inviteMembers,
  listOrganizations,
  listTenants,
  listUsers,
  sendStepUpCode,
  signOut,
  updateMe,
  updateOrganization,
} from 'sdk';
import { appConfig } from 'shared';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { onMutation } from '#/lib/mutation-bus';
import { actorsTable } from '#/modules/actors/actors-db';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { deleteDueTenants } from '#/modules/tenants/operations/delete-due-tenants';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { usersTable } from '#/modules/user/user-db';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import {
  CookieJar,
  createOrganizationAdminUser,
  createSystemAdminUser,
  createTestSession,
  expectRejection,
  openHeldLink,
  sentEmails,
  setCookiePair,
} from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient, dataOf, type TestResult } from '../test-client';
import { clearSecurityTestData, createTestTenant } from './helpers';

overrideConfig(appConfig.has, { demos: true, publicCounts: true });

afterEach(clearSecurityTestData);

/** An app clears what it keeps for a demo from its `organization.deleted` handler. */
const deletedOrganizationIds: string[] = [];
onMutation('organization.deleted', async (_ctx, { before }) => {
  deletedOrganizationIds.push(...before.map(({ id }) => id));
});

const idsOf = (result: TestResult<{ results: { id: string }[] }>) => dataOf(result).results.map(({ id }) => id);

/** Not revoked: a replaced session keeps its row. */
const isLive = () => isNull(sessionsTable.revokedAt);

const rows = async (table: typeof usersTable | typeof actorsTable | typeof tenantsTable, id: string) =>
  (await db.select({ total: count() }).from(table).where(eq(table.id, id)))[0].total;

/** Nothing a demo does may email a third party, outlive its tenant or turn the demo into an account. */
describe('Demo tenants', async () => {
  const call = await createAppClient();

  /** Takes a demo from a browser of its own. */
  const takeDemo = async () => {
    const result = await call(createDemo, {
      headers: { ...defaultHeaders, 'x-forwarded-for': `10.0.${Math.floor(Math.random() * 250)}.${nanoid(2).length}` },
    });
    expect(result.response.status).toBe(201);
    const tenant = dataOf(result);
    const cookie = setCookiePair(result.response, 'session');
    const [demoUser] = await db
      .select({ id: usersTable.id, email: usersTable.email })
      .from(tenantsTable)
      .innerJoin(usersTable, eq(usersTable.id, tenantsTable.createdBy))
      .where(eq(tenantsTable.id, tenant.id));
    return { tenant: { ...tenant, organization: tenant.organization! }, headers: { ...defaultHeaders, Cookie: cookie }, user: demoUser };
  };

  it('must not let a demo session create a tenant, set up a sign-in method or invite anyone, while a live admin invites', async () => {
    const demo = await takeDemo();
    expect(demo.tenant.kind).toBe('demo');
    expect(demo.tenant.expiresAt).not.toBeNull();
    // The placeholder stays in the row; the API serves the account as anonymous, with no address.
    expect(demo.user.email.endsWith('.invalid')).toBe(true);
    const me = dataOf(await call(getMe, { headers: demo.headers }));
    expect(me.user).toMatchObject({ email: null, isAnonymous: true });

    const organization = { id: `temp-${nanoid(8)}`, name: 'Second', slug: `second-${nanoid(8)}` };
    const created = await call(batchCreateOrganizations, { body: [organization], headers: demo.headers });
    await expectRejection(created, 403, 'anonymous_session_restricted');

    const totp = await call(createTotp, { body: { code: '000000' }, headers: demo.headers });
    await expectRejection(totp, 403, 'anonymous_session_restricted');

    const invite = (organizationId: string) => ({
      path: { organizationId },
      query: { channelType: 'organization' as const, channelId: organizationId },
      body: { emails: ['third-party@security-test.com'], role: memberRole },
    });
    const invited = await call(inviteMembers, { ...invite(demo.tenant.organization.id), headers: demo.headers });
    await expectRejection(invited, 403, 'restrict_by_tenant_kind');
    expect(sentEmails()).toHaveLength(0);

    // The rightful user: an admin of a live tenant invites, and the invitation goes out.
    const live = await createTestTenant('demo-live');
    const liveInvite = await call(inviteMembers, {
      ...invite(live.organization.id),
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
    expect(liveInvite.response.status).toBe(200);
    expect(sentEmails().map(({ recipient }) => recipient.email)).toEqual(['third-party@security-test.com']);
  });

  // Bug: anyone takes a demo, and its 409 `slug_exists` told which organizations and users exist; a free slug was theirs to hold.
  it('must not learn whether a slug is taken, nor hold one, via a demo organization or its account', async () => {
    const demo = await takeDemo();
    const { organization: taken } = await createTestTenant('demo-taken-slug');
    const path = { organizationId: demo.tenant.organization.id };

    for (const slug of [taken.slug, `free-${nanoid(8)}`.toLowerCase()]) {
      const renamed = await call(updateOrganization, { path, body: { slug }, headers: demo.headers });
      await expectRejection(renamed, 403, 'restrict_by_tenant_kind');
      const renamedAccount = await call(updateMe, { body: { slug }, headers: demo.headers });
      await expectRejection(renamedAccount, 403, 'anonymous_session_restricted');
    }

    // Positive control: a demo edits the rest, its own slug sent along.
    const kept = await call(updateOrganization, { path, body: { name: 'Tried out', slug: demo.tenant.organization.slug }, headers: demo.headers });
    expect(kept.response.status).toBe(200);
    expect((await call(updateMe, { body: { givenName: 'Robin' }, headers: demo.headers })).response.status).toBe(200);
  });

  it('signs a demo in for no longer than its tenant, and gives a browser whose demo ended a new one', async () => {
    const demo = await takeDemo();
    const [session] = await db.select({ expiresAt: sessionsTable.expiresAt }).from(sessionsTable).where(eq(sessionsTable.userId, demo.user.id));
    expect(session.expiresAt <= String(demo.tenant.expiresAt)).toBe(true);
    // The browser forgets the demo at the session's end without asking: `/me` returns that time.
    const me = dataOf(await call(getMe, { headers: demo.headers }));
    expect(me.session.expiresAt).toBe(session.expiresAt);

    await db
      .update(tenantsTable)
      .set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(tenantsTable.id, demo.tenant.id));
    const next = await call(createDemo, { headers: { ...demo.headers, 'x-forwarded-for': '10.200.0.1' } });
    expect(next.response.status).toBe(201);
    expect(dataOf(next).id).not.toBe(demo.tenant.id);
    expect(
      (
        await db
          .select()
          .from(sessionsTable)
          .where(and(eq(sessionsTable.userId, demo.user.id), isLive()))
      ).length,
    ).toBe(0);
  });

  it('must not let a demo account bind or accept an invitation, nor be emailed a step-up code', async () => {
    const demo = await takeDemo();
    const live = await createTestTenant('demo-invited');
    const { rawToken } = await createInvitation({
      organization: { id: live.organization.id },
      email: `invited-${nanoid(6)}@security-test.com`,
      createdBy: live.user.id,
    });
    const browser = new CookieJar([demo.headers.Cookie]);
    await openHeldLink('invitation', rawToken, browser);
    const asDemo = () => ({ headers: { ...defaultHeaders, Cookie: browser.header() } });

    await expectRejection(await call(confirmInvitationAddress, asDemo()), 403, 'anonymous_session_restricted');
    await expectRejection(await call(acceptInvitationToken, asDemo()), 403, 'anonymous_session_restricted');
    await expectRejection(await call(sendStepUpCode, { headers: demo.headers }), 403, 'anonymous_session_restricted');
    expect(sentEmails()).toHaveLength(0);
    const elsewhere = await db
      .select()
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, demo.user.id), eq(membershipsTable.organizationId, live.organization.id)));
    expect(elsewhere).toEqual([]);
  });

  it('must not let a signed-out demo come back: its account goes at the sign-out, after the organization delete ends the demo', async () => {
    const demo = await takeDemo();
    const out = await call(signOut, { headers: demo.headers });
    expect(out.response.status).toBe(204);

    expect(await rows(usersTable, demo.user.id)).toBe(0);
    const [tenant] = await db.select({ status: tenantsTable.status }).from(tenantsTable).where(eq(tenantsTable.id, demo.tenant.id));
    expect(tenant.status).toBe('deleted');
    expect(deletedOrganizationIds).toContain(demo.tenant.organization.id);
    // The cookie a browser kept signs nobody in; that browser takes a new demo.
    await expectRejection(await call(getMe, { headers: demo.headers }), 401, 'no_session');
    const next = await call(createDemo, { headers: { ...demo.headers, 'x-forwarded-for': '10.201.0.1' } });
    expect([201, 503]).toContain(next.response.status);
    expect(next.data?.id).not.toBe(demo.tenant.id);
  });

  it('gives a browser its demo back, rejects a signed-in account and is gone while the feature is off', async () => {
    const demo = await takeDemo();
    const again = await call(createDemo, { headers: demo.headers });
    expect(again.response.status).toBe(200);
    expect(dataOf(again).id).toBe(demo.tenant.id);

    const live = await createTestTenant('demo-signed-in');
    const signedIn = await call(createDemo, { headers: { ...defaultHeaders, Cookie: live.sessionCookie } });
    await expectRejection(signedIn, 409, 'demo_signed_in');

    const restore = overrideConfig(appConfig.has, { demos: false });
    try {
      const off = await call(createDemo, { headers: defaultHeaders });
      expect(off.response.status).toBe(404);
    } finally {
      restore();
    }
  });

  it('ends an expired demo at once and removes it with its account and actor, keeping an account with a proven address', async () => {
    const demo = await takeDemo();
    const proven = await createOrganizationAdminUser(`demo-guest-${nanoid(6)}@security-test.com`, demo.tenant.organization.id, adminRole);
    const path = { organizationId: demo.tenant.organization.id };
    expect((await call(getOrganization, { path, headers: demo.headers })).response.status).toBe(200);

    await db
      .update(tenantsTable)
      .set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(tenantsTable.id, demo.tenant.id));
    // The guard reads the tenant from its cache; the update above goes through no cache, so a fresh read is forced.
    const { invalidateCache } = await import('#/middlewares/guard/invalidate-cache');
    invalidateCache.tenant(demo.tenant.id);
    const expired = await call(getOrganization, { path, headers: demo.headers });
    expect(expired.response.status).toBe(403);

    expect(await deleteDueTenants()).toBe(1);

    expect(await rows(tenantsTable, demo.tenant.id)).toBe(0);
    expect(await rows(usersTable, demo.user.id)).toBe(0);
    expect(await rows(actorsTable, demo.user.id)).toBe(0);
    expect(await rows(usersTable, proven.id)).toBe(1);
    // A demo held no customer's data: the operator gets no removal email.
    expect(sentEmails()).toHaveLength(0);
    const gone = await call(createDemo, { headers: demo.headers });
    expect([201, 503]).toContain(gone.response.status);
  });

  it('keeps test and demo tenants out of the public counts and the admin lists until asked for', async () => {
    const live = await createTestTenant('demo-counted');
    const test = await createTestTenant('demo-test', 'test');
    const demo = await takeDemo();
    const admin = await createSystemAdminUser(`demo-sysadmin-${nanoid(6)}@security-test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };

    const counts = dataOf(await call(getPublicCounts, { headers: defaultHeaders }));
    const [{ organizations }] = await db.select({ organizations: count() }).from(organizationsTable);
    const [{ proven }] = await db.select({ proven: count() }).from(emailsTable);
    // Of the three organizations only the live one counts; of the proven accounts the test tenant's member stays out.
    expect(organizations).toBe(3);
    expect(counts.organization).toBe(1);
    expect(counts.user).toBe(proven - 1);

    expect(idsOf(await call(listTenants, { headers }))).toEqual([live.organization.id]);
    expect(idsOf(await call(listTenants, { query: { kind: 'test,demo' }, headers })).sort()).toEqual([test.organization.id, demo.tenant.id].sort());
    // The system role lists no organization the admin is no member of: the tenants list is the system's.
    expect(idsOf(await call(listOrganizations, { headers }))).toEqual([]);
    expect(idsOf(await call(listUsers, { headers }))).not.toContain(demo.user.id);
    expect(idsOf(await call(listUsers, { query: { includeAnonymous: true }, headers }))).toContain(demo.user.id);
    // A member asking for anonymous accounts is rejected: the switch belongs to the system table.
    const member = await call(listUsers, { query: { includeAnonymous: true }, headers: { ...defaultHeaders, Cookie: live.sessionCookie } });
    await expectRejection(member, 403, 'forbidden');
  });
});
