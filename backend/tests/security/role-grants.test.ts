// review:unreviewed

import { eq, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  acceptInvitation,
  batchDeleteMembers,
  createApiKey,
  createServiceAccount,
  deleteInvitation,
  getMe,
  resendInvitation,
  updateMembership,
  updateServiceAccount,
} from 'sdk';
import { buildPolicyIndex, type EntityRole, type OrganizationRole, policyMatrix } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, createTestUser, type ErrorResponse, expectRefusal } from '../helpers';
import { createInvitation, inviteToOrganization } from '../invitations/helpers';
import { assumeMembersReadPeople } from '../members-read-people';
import { createAppClient, type TestResult } from '../test-client';
import { clearSecurityTestData, createFactorOrgUser, orgMembershipOf } from './helpers';

assumeMembersReadPeople();

interface User {
  id: string;
  email: string;
  sessionCookie: string;
}

interface Fixture {
  org: { id: string; tenantId: string };
  admin: User;
  /** A second holder of the top role, targeted by the acts. */
  otherAdmin: User;
  member: User;
  /** The address of a pending invitation at the member role, sent by the admin. */
  invitee: string;
  /** The address of a pending invitation at the top role, sent by the admin. */
  topInvitee: string;
  /** A service account at the top role with one key, and a disabled one, both the admin's. */
  account: string;
  apiKey: string;
  disabledAccount: string;
}

interface Row {
  act: string;
  attempt: (fixture: Fixture, actor: User) => Promise<TestResult>;
  /** What a refused attempt must have left as it was. */
  unchanged: (fixture: Fixture) => Promise<void>;
  /** The status the admin gets for the same attempt. */
  okStatus: number;
}

/**
 * An actor assigns no role above their own. The suite gives `memberRole` `update` and `delete` on the
 * organization: the role rank, not the action check before it, then answers each attempt.
 */
describe('Role grants above the actor', async () => {
  const call = await createAppClient();
  const memberCell = buildPolicyIndex(policyMatrix, 'organization').get(`organization:${memberRole}`);
  if (!memberCell) throw new Error(`The organization policy has no cell for ${memberRole}`);
  const configured = { ...memberCell };

  beforeAll(() => Object.assign(memberCell, { update: 1, delete: 1 }));
  afterAll(() => Object.assign(memberCell, configured));
  afterEach(async () => await clearSecurityTestData());

  const headers = (as: { sessionCookie: string }) => ({ ...defaultHeaders, Cookie: as.sessionCookie });
  const invitationsTo = (email: string) => db.select().from(invitationsTable).where(eq(invitationsTable.email, email));
  const keysOf = (actorId: string) => db.select().from(apiKeysTable).where(eq(apiKeysTable.actorId, actorId));
  const statusOf = async (id: string) =>
    (await db.select({ status: serviceAccountsTable.status }).from(serviceAccountsTable).where(eq(serviceAccountsTable.id, id)))[0]?.status;

  const serviceAccount = async (org: Fixture['org'], admin: User, role: OrganizationRole) => {
    const { data, response } = await call(createServiceAccount, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      body: { name: `${role} bot`, role, apiKey: { name: 'deploy', scopes: 'all' } },
      headers: headers(admin),
    });
    expect(response.status).toBe(201);
    return data as { serviceAccount: { id: string }; apiKey: { id: string } };
  };

  const fixture = async (name: string): Promise<Fixture> => {
    // Lowercase: an invite stores its address in lowercase.
    const label = `${name}-${nanoid(6)}`.toLowerCase();
    const org = await createTestOrganization();
    const admin = await createFactorOrgUser(call, org.tenantId, org.id, `${label}-admin`, adminRole);
    const otherAdmin = await createFactorOrgUser(call, org.tenantId, org.id, `${label}-other-admin`, adminRole);
    const member = await createFactorOrgUser(call, org.tenantId, org.id, `${label}-member`, memberRole);
    const invitee = `${label}-invitee@security-test.com`;
    await createInvitation({ organization: org, email: invitee, createdBy: admin.id });
    const topInvitee = `${label}-top-invitee@security-test.com`;
    await createInvitation({ organization: org, email: topInvitee, createdBy: admin.id, role: adminRole });
    const { serviceAccount: account, apiKey } = await serviceAccount(org, admin, adminRole);
    const { serviceAccount: disabled } = await serviceAccount(org, admin, adminRole);
    const path = { tenantId: org.tenantId, organizationId: org.id, serviceAccountId: disabled.id };
    expect((await call(updateServiceAccount, { path, body: { status: 'disabled' }, headers: headers(admin) })).response.status).toBe(200);
    return { org, admin, otherAdmin, member, invitee, topInvitee, account: account.id, apiKey: apiKey.id, disabledAccount: disabled.id };
  };

  const invite = ({ org }: Fixture, actor: User, email: string, role: EntityRole) => inviteToOrganization(org, [email], role, actor.sessionCookie);
  const setRole = async ({ org }: Fixture, actor: User, target: User, role: EntityRole) =>
    call(updateMembership, {
      path: { tenantId: org.tenantId, organizationId: org.id, membershipId: (await orgMembershipOf(target.id, org.id)).id },
      body: { role },
      headers: headers(actor),
    });
  const accountPath = ({ org }: Fixture, serviceAccountId: string) => ({ tenantId: org.tenantId, organizationId: org.id, serviceAccountId });
  const topInvitationPath = async ({ org, topInvitee }: Fixture) => {
    const [invitation] = await invitationsTo(topInvitee);
    if (!invitation) throw new Error('The fixture holds no invitation at the top role');
    return { tenantId: org.tenantId, organizationId: org.id, invitationId: invitation.id };
  };

  /** Expects the `role_exceeds_actor` refusal: a 403 from the earlier action check fails the row. */
  const expectRoleRefusal = async ({ response, error }: TestResult) => {
    await expectRefusal({ response, error }, 403, 'forbidden');
    expect((error as ErrorResponse).reason).toBe('role_exceeds_actor');
  };

  describe("must not grant a role above the actor's own", () => {
    const rows: Row[] = [
      {
        act: 'promote themselves to the top role',
        attempt: (fixture, actor) => setRole(fixture, actor, actor, adminRole),
        unchanged: async ({ org, member }) => expect((await orgMembershipOf(member.id, org.id)).role).toBe(memberRole),
        okStatus: 200,
      },
      {
        act: 'invite someone at the top role',
        attempt: (fixture, actor) => invite(fixture, actor, `newcomer-${actor.id}@security-test.com`, adminRole),
        unchanged: async ({ member }) => expect(await invitationsTo(`newcomer-${member.id}@security-test.com`)).toEqual([]),
        okStatus: 200,
      },
      {
        act: 'raise a pending invitation to the top role',
        attempt: (fixture, actor) => invite(fixture, actor, fixture.invitee, adminRole),
        unchanged: async ({ invitee }) => expect((await invitationsTo(invitee)).map(({ role }) => role)).toEqual([memberRole]),
        okStatus: 200,
      },
      {
        act: 'demote a holder of the top role',
        attempt: (fixture, actor) => setRole(fixture, actor, fixture.otherAdmin, memberRole),
        unchanged: async ({ org, otherAdmin }) => expect((await orgMembershipOf(otherAdmin.id, org.id)).role).toBe(adminRole),
        okStatus: 200,
      },
      {
        act: 'remove a holder of the top role',
        attempt: ({ org, otherAdmin }, actor) =>
          call(batchDeleteMembers, {
            path: { tenantId: org.tenantId, organizationId: org.id },
            query: { channelId: org.id, channelType: 'organization' },
            body: { ids: [otherAdmin.id] },
            headers: headers(actor),
          }),
        unchanged: async ({ org, otherAdmin }) => expect(await orgMembershipOf(otherAdmin.id, org.id)).toBeDefined(),
        okStatus: 200,
      },
      {
        act: 'withdraw an invitation at the top role',
        attempt: async (fixture, actor) => call(deleteInvitation, { path: await topInvitationPath(fixture), headers: headers(actor) }),
        unchanged: async ({ topInvitee }) => expect(await invitationsTo(topInvitee)).toHaveLength(1),
        okStatus: 204,
      },
      {
        act: 'resend an invitation at the top role',
        attempt: async (fixture, actor) => call(resendInvitation, { path: await topInvitationPath(fixture), headers: headers(actor) }),
        unchanged: async ({ topInvitee }) => expect((await invitationsTo(topInvitee)).map(({ emailedAt }) => emailedAt)).toEqual([null]),
        okStatus: 204,
      },
    ];

    it.each(rows)('must not $act via a lower role that manages the organization', async ({ attempt, unchanged }) => {
      const shared = await fixture('grant');
      await expectRoleRefusal(await attempt(shared, shared.member));
      await unchanged(shared);
    });

    it('lets the top role do each and the lower role hand out its own (rightful controls), and a system admin who is no member none', async () => {
      for (const { act, attempt, okStatus } of rows) {
        const own = await fixture('grant-control');
        expect((await attempt(own, own.admin)).response.status, act).toBe(okStatus);
      }

      const own = await fixture('grant-floor');
      expect((await invite(own, own.member, 'floor@security-test.com', memberRole)).response.status).toBe(200);
      expect((await invitationsTo('floor@security-test.com')).map(({ role }) => role)).toEqual([memberRole]);

      // The tenant refuses the system role alone: the admin joins the organization to hand out its roles.
      const sysAdmin = await createSystemAdminUser('grant-sysadmin@security-test.com');
      const asSysAdmin = { ...sysAdmin, sessionCookie: await createTestSession(sysAdmin) };
      await expectRefusal(await invite(own, asSysAdmin, 'by-sysadmin@security-test.com', adminRole), 403, 'forbidden');
      expect(await invitationsTo('by-sysadmin@security-test.com')).toEqual([]);
    });

    it('must not email an invitation at the top role again by inviting its address at their own role', async () => {
      const shared = await fixture('again');
      const { data, response } = await invite(shared, shared.member, shared.topInvitee, memberRole);
      expect(response.status).toBe(200);
      expect(data).toMatchObject({ outcomes: [], refusedEmails: [shared.topInvitee] });
      expect((await invitationsTo(shared.topInvitee)).map(({ role, emailedAt }) => ({ role, emailedAt }))).toEqual([
        { role: adminRole, emailedAt: null },
      ]);

      // Rightful control: an invitation at their own role goes out again.
      const again = await invite(shared, shared.member, shared.invitee, memberRole);
      expect(again.data).toMatchObject({ outcomes: [{ email: shared.invitee, outcome: 'resend' }], refusedEmails: [] });
    });
  });

  describe('must not act on a role that changed under the request', () => {
    type Writer = Pick<typeof db, 'update'>;
    const demotion = async (user: User, org: Fixture['org']) => {
      const { id } = await orgMembershipOf(user.id, org.id);
      return (on: Writer) => on.update(membershipsTable).set({ role: memberRole }).where(eq(membershipsTable.id, id));
    };

    /** Runs `write` in a transaction left open; the returned commit waits until a request blocks on its rows. */
    const inFlight = async (write: (tx: Writer) => Promise<unknown>) => {
      let end = () => {};
      const ended = new Promise<void>((resolve) => {
        end = resolve;
      });
      let holding: (pid: number) => void = () => {};
      const held = new Promise<number>((resolve) => {
        holding = resolve;
      });
      const done = db.transaction(async (tx) => {
        await write(tx);
        const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        holding(rows[0].pid);
        await ended;
      });
      onTestFinished(async () => {
        end();
        await done.catch(() => undefined);
      });
      const pid = await held;
      return async () => {
        await vi.waitFor(async () => {
          const { rows } = await db.execute<{ waiting: number }>(
            sql`select count(*)::int as waiting from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`,
          );
          expect(rows[0].waiting).toBe(1);
        });
        end();
        await done;
      };
    };

    it("must not promote themselves while this process's cached session still names them at the top role", async () => {
      const shared = await fixture('stale');
      const { org, otherAdmin } = shared;
      // A first request caches the other admin's memberships in this process; another process then demotes them.
      expect((await call(getMe, { headers: headers(otherAdmin) })).response.status).toBe(200);
      await (await demotion(otherAdmin, org))(db);

      await expectRoleRefusal(await setRole(shared, otherAdmin, otherAdmin, adminRole));
      expect((await orgMembershipOf(otherAdmin.id, org.id)).role).toBe(memberRole);
    });

    it('must not demote a holder of the top role who demotes them at the same moment', async () => {
      const shared = await fixture('mutual');
      const { org, admin, otherAdmin } = shared;
      // A third admin keeps the rule that protects the organization's last admin from answering first.
      await createFactorOrgUser(call, org.tenantId, org.id, `mutual-third-${nanoid(6)}`, adminRole);
      const commit = await inFlight(await demotion(otherAdmin, org));

      const attempt = setRole(shared, otherAdmin, admin, memberRole);
      await commit();

      await expectRoleRefusal(await attempt);
      expect((await orgMembershipOf(admin.id, org.id)).role).toBe(adminRole);
    });

    it('must not withdraw an invitation raised to the top role while the withdrawal checks it', async () => {
      const shared = await fixture('raised');
      const [invitation] = await invitationsTo(shared.invitee);
      const commit = await inFlight((tx) => tx.update(invitationsTable).set({ role: adminRole }).where(eq(invitationsTable.id, invitation.id)));

      const path = { tenantId: shared.org.tenantId, organizationId: shared.org.id, invitationId: invitation.id };
      const attempt = call(deleteInvitation, { path, headers: headers(shared.member) });
      await commit();

      await expectRefusal(await attempt, 409, 'write_conflict');
      expect((await invitationsTo(shared.invitee)).map(({ role }) => role)).toEqual([adminRole]);
    });

    it("must not judge an accept on the sender it read before another admin's resend in flight", async () => {
      const shared = await fixture('resent');
      const invitee = await createTestUser(`resent-${nanoid(6).toLowerCase()}@security-test.com`);
      const { inactiveMembership } = await createInvitation({
        organization: shared.org,
        email: invitee.email,
        createdBy: shared.admin.id,
        role: adminRole,
        userId: invitee.id,
      });
      expect((await setRole(shared, shared.otherAdmin, shared.admin, memberRole)).response.status).toBe(200);
      const commit = await inFlight((tx) =>
        tx
          .update(invitationsTable)
          .set({ updatedBy: shared.otherAdmin.id, updatedAt: new Date().toISOString() })
          .where(eq(invitationsTable.id, inactiveMembership.id)),
      );

      const attempt = call(acceptInvitation, {
        path: { invitationId: inactiveMembership.id },
        headers: headers({ sessionCookie: await createTestSession(invitee) }),
      });
      await commit();

      expect((await attempt).response.status).toBe(200);
      expect((await orgMembershipOf(invitee.id, shared.org.id)).role).toBe(adminRole);
    });
  });

  describe("must not let an invitation outlive its sender's role", () => {
    it('answers 404 to the accept of an invitation at the top role whose sender was demoted, and deletes it', async () => {
      const shared = await fixture('lapsed');
      const invited = async (label: string, sender: User) => {
        const invitee = await createTestUser(`${label}-${nanoid(6).toLowerCase()}@security-test.com`);
        const { inactiveMembership } = await createInvitation({
          organization: shared.org,
          email: invitee.email,
          createdBy: sender.id,
          role: adminRole,
          userId: invitee.id,
        });
        const accept = async () =>
          call(acceptInvitation, {
            path: { invitationId: inactiveMembership.id },
            headers: headers({ sessionCookie: await createTestSession(invitee) }),
          });
        return { invitee, accept };
      };
      const fromDemoted = await invited('lapsed', shared.admin);
      const fromAdmin = await invited('kept', shared.otherAdmin);
      expect((await setRole(shared, shared.otherAdmin, shared.admin, memberRole)).response.status).toBe(200);

      await expectRefusal(await fromDemoted.accept(), 404, 'not_found');
      expect(await orgMembershipOf(fromDemoted.invitee.id, shared.org.id)).toBeUndefined();
      expect(await invitationsTo(fromDemoted.invitee.email)).toEqual([]);

      // Rightful control: the invitation of a sender who still holds the role is accepted.
      expect((await fromAdmin.accept()).response.status).toBe(200);
      expect((await orgMembershipOf(fromAdmin.invitee.id, shared.org.id)).role).toBe(adminRole);
    });

    it("must not revive a demoted sender's invitation at its role when another admin invites its address at a lower one", async () => {
      const shared = await fixture('revived');
      const invitee = await createTestUser(`revived-${nanoid(6).toLowerCase()}@security-test.com`);
      const { inactiveMembership } = await createInvitation({
        organization: shared.org,
        email: invitee.email,
        createdBy: shared.admin.id,
        role: adminRole,
        userId: invitee.id,
      });
      expect((await setRole(shared, shared.otherAdmin, shared.admin, memberRole)).response.status).toBe(200);

      const { data } = await invite(shared, shared.otherAdmin, invitee.email, memberRole);
      expect(data).toMatchObject({ outcomes: [{ email: invitee.email, outcome: 'resend' }], refusedEmails: [] });
      const accepted = await call(acceptInvitation, {
        path: { invitationId: inactiveMembership.id },
        headers: headers({ sessionCookie: await createTestSession(invitee) }),
      });

      expect(accepted.response.status).toBe(200);
      expect((await orgMembershipOf(invitee.id, shared.org.id)).role).toBe(memberRole);
    });
  });

  describe('a role the configuration no longer declares', () => {
    // A role stored before the configuration dropped it: the column takes any name.
    const retired = sql`'retired'`;

    it('counts as the least role for a removal and is given to nobody', async () => {
      const { org, admin, member } = await fixture('retired');
      await db
        .update(membershipsTable)
        .set({ role: retired })
        .where(eq(membershipsTable.id, (await orgMembershipOf(member.id, org.id)).id));

      const removed = await call(batchDeleteMembers, {
        path: { tenantId: org.tenantId, organizationId: org.id },
        query: { channelId: org.id, channelType: 'organization' },
        body: { ids: [member.id] },
        headers: headers(admin),
      });
      expect(removed.response.status).toBe(200);
      expect(await orgMembershipOf(member.id, org.id)).toBeUndefined();

      const invitee = await createTestUser(`retired-${nanoid(6).toLowerCase()}@security-test.com`);
      const { inactiveMembership: invitation } = await createInvitation({
        organization: org,
        email: invitee.email,
        createdBy: admin.id,
        userId: invitee.id,
      });
      await db.update(invitationsTable).set({ role: retired }).where(eq(invitationsTable.id, invitation.id));
      const accepted = await call(acceptInvitation, {
        path: { invitationId: invitation.id },
        headers: headers({ sessionCookie: await createTestSession(invitee) }),
      });
      await expectRefusal(accepted, 400, 'invalid_role');
      expect(await orgMembershipOf(invitee.id, org.id)).toBeUndefined();
    });
  });

  describe("must not manage a service account whose role outranks the actor's", () => {
    const rows: Row[] = [
      {
        act: 'create a service account at the top role',
        attempt: ({ org }, actor) =>
          call(createServiceAccount, {
            path: { tenantId: org.tenantId, organizationId: org.id },
            body: { name: 'mine', role: adminRole },
            headers: headers(actor),
          }),
        unchanged: async ({ org }) =>
          expect(await db.select().from(serviceAccountsTable).where(eq(serviceAccountsTable.tenantId, org.tenantId))).toHaveLength(2),
        okStatus: 201,
      },
      {
        act: 'issue a key for a service account at the top role',
        attempt: (fixture, actor) =>
          call(createApiKey, { path: accountPath(fixture, fixture.account), body: { name: 'mine', scopes: 'all' }, headers: headers(actor) }),
        unchanged: async ({ account }) => expect(await keysOf(account)).toHaveLength(1),
        okStatus: 201,
      },
      {
        act: 'roll the key of a service account at the top role',
        attempt: (fixture, actor) =>
          call(createApiKey, {
            path: accountPath(fixture, fixture.account),
            body: { name: 'mine', rollFrom: fixture.apiKey, rollOverlapDays: 1 },
            headers: headers(actor),
          }),
        unchanged: async ({ account }) => expect((await keysOf(account)).map(({ expiresAt }) => expiresAt)).toEqual([null]),
        okStatus: 201,
      },
      {
        act: 're-enable a service account at the top role',
        attempt: (fixture, actor) =>
          call(updateServiceAccount, { path: accountPath(fixture, fixture.disabledAccount), body: { status: 'active' }, headers: headers(actor) }),
        unchanged: async ({ disabledAccount }) => expect(await statusOf(disabledAccount)).toBe('disabled'),
        okStatus: 200,
      },
    ];

    it.each(rows)('must not $act via a lower role that manages the organization', async ({ attempt, unchanged }) => {
      const shared = await fixture('account');
      await expectRoleRefusal(await attempt(shared, shared.member));
      await unchanged(shared);
    });

    it('lets the top role do each and the lower role manage an account at its own role (rightful controls)', async () => {
      for (const { act, attempt, okStatus } of rows) {
        const own = await fixture('account-control');
        expect((await attempt(own, own.admin)).response.status, act).toBe(okStatus);
      }

      const own = await fixture('account-floor');
      const { serviceAccount: account } = await serviceAccount(own.org, own.admin, memberRole);
      const issued = await call(createApiKey, {
        path: accountPath(own, account.id),
        body: { name: 'mine', scopes: 'all' },
        headers: headers(own.member),
      });
      expect(issued.response.status).toBe(201);
    });
  });
});
