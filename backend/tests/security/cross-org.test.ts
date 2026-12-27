// review:unreviewed

import { and, eq } from 'drizzle-orm';
import {
  batchCreateAttachments,
  batchDeleteAttachments,
  batchDeleteMembers,
  batchUpdateAttachments,
  getAttachment,
  getOrganization,
  getUser,
  inviteMembers,
  listAttachments,
  listInvitations,
  listMembers,
  listUsers,
  resendInvitation,
  updateMembership,
} from 'sdk';
import { appConfig } from 'shared';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import type { TestEntityHierarchyPlan } from 'shared/testing/test-entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import { createTestOrganization, expectRejection, insertOrgMembership, maintenanceDb } from '../helpers';
import { attachmentBody, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient, dataOf, type TestResult } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });
overrideConfig(appConfig.has, { userProfiles: true });

const renameStx = () => mockStxFor('name');

interface Session {
  sessionCookie: string;
}
const notFound = { status: 404, type: 'not_found' };
const forbidden = { status: 403, type: 'forbidden' };

interface Row {
  route: string;
  attempt: (as: Session) => Promise<TestResult>;
  /** The rejection of a foreign id, the same as for an id that identifies nothing. */
  rejection?: { status: number; type: string };
  unchanged?: () => Promise<void>;
}

/**
 * Org B's ids go on org A's own path, which passes `tenantGuard`: `orgGuard` and the handlers are the barrier.
 * Organizations and memberships sit outside RLS: for them the handlers' check is the only barrier.
 */
describe('Cross-organization API isolation', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own', delete: 'own' });
  const call = await createAppClient();
  let tenant: TestTenant;
  let plan: TestEntityHierarchyPlan;
  let orgB: { id: string; name: string };
  let planB: TestEntityHierarchyPlan;
  let userB: { id: string; email: string; sessionCookie: string };
  /** A member of org A and an admin of org B, whose org B role must not carry over to org A's path. */
  let insider: { id: string; email: string; sessionCookie: string };
  let attachmentB: { id: string; name: string | null };
  let membershipB: { id: string };
  let invitationB: { id: string };
  const invitedByAttacker = 'cross-org-newcomer@security-test.com';

  const headers = (as: Session) => ({ ...defaultHeaders, Cookie: as.sessionCookie });
  const attachmentRow = async (id: string) => (await maintenanceDb.select().from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0];
  const membershipRow = async (id: string) => (await db.select().from(membershipsTable).where(eq(membershipsTable.id, id)))[0];

  beforeAll(async () => {
    tenant = await createTestTenant('org-isolation');
    plan = await seedAttachmentHome({ id: tenant.organization.id }, tenant.user.id);

    const secondOrg = await createTestOrganization();
    orgB = { id: secondOrg.id, name: secondOrg.name };
    userB = await createOrgUser(orgB.id, 'org-b', adminRole);
    planB = await seedAttachmentHome(orgB, userB.id);

    insider = await createOrgUser(tenant.organization.id, 'org-both', memberRole);
    await joinAttachmentHome({ id: tenant.organization.id }, plan, insider.id);
    await insertOrgMembership(insider.id, orgB, { role: adminRole, displayOrder: 2 });

    const attachmentId = generateId();
    const created = await call(batchCreateAttachments, {
      path: { organizationId: orgB.id },
      body: [attachmentBody(attachmentId, planB)],
      headers: headers(userB),
    });
    expect(created.response.status).toBe(201);
    attachmentB = { id: attachmentId, name: (await attachmentRow(attachmentId)).name };
    [membershipB] = await db
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, userB.id), eq(membershipsTable.channelId, orgB.id)));
    invitationB = (await createInvitation({ organization: orgB, email: 'cross-org-invitee@security-test.com', createdBy: userB.id })).invitation;
  });

  afterAll(async () => {
    await clearSecurityTestData();
  });

  /** Every route that takes one of org B's ids; read-sweep.test.ts tries a channel or product id in a path. */
  const rows: Row[] = [
    {
      route: 'batchDeleteAttachments',
      attempt: (as) =>
        call(batchDeleteAttachments, {
          path: { organizationId: tenant.organization.id },
          body: { ids: [attachmentB.id], stx: { mutationId: generateId(), sourceId: 'cross-org' } },
          headers: headers(as),
        }),
      rejection: forbidden,
      unchanged: async () => expect((await attachmentRow(attachmentB.id)).deletedAt).toBeNull(),
    },
    {
      route: 'listMembers',
      attempt: (as) =>
        call(listMembers, {
          path: { organizationId: tenant.organization.id },
          query: { channelId: orgB.id, channelType: 'organization' },
          headers: headers(as),
        }),
    },
    {
      route: 'listInvitations',
      attempt: (as) =>
        call(listInvitations, {
          path: { organizationId: tenant.organization.id },
          query: { channelId: orgB.id, channelType: 'organization' },
          headers: headers(as),
        }),
    },
    {
      route: 'updateMembership',
      attempt: (as) =>
        call(updateMembership, {
          path: { organizationId: tenant.organization.id, membershipId: membershipB.id },
          body: { role: memberRole } as never,
          headers: headers(as),
        }),
      unchanged: async () => expect((await membershipRow(membershipB.id)).role).toBe(adminRole),
    },
    {
      route: 'batchDeleteMembers',
      attempt: (as) =>
        call(batchDeleteMembers, {
          path: { organizationId: tenant.organization.id },
          query: { channelId: orgB.id, channelType: 'organization' },
          body: { ids: [userB.id] },
          headers: headers(as),
        }),
      unchanged: async () => expect(await membershipRow(membershipB.id)).toBeDefined(),
    },
    {
      route: 'inviteMembers',
      attempt: (as) =>
        call(inviteMembers, {
          path: { organizationId: tenant.organization.id },
          query: { channelId: orgB.id, channelType: 'organization' },
          body: { emails: [invitedByAttacker], role: memberRole },
          headers: headers(as),
        }),
      unchanged: async () => expect(await db.select().from(invitationsTable).where(eq(invitationsTable.email, invitedByAttacker))).toHaveLength(0),
    },
    {
      route: 'resendInvitation',
      attempt: (as) =>
        call(resendInvitation, {
          path: { organizationId: tenant.organization.id, invitationId: invitationB.id },
          headers: headers(as),
        }),
      unchanged: async () => expect(mailer.sendEmails).not.toHaveBeenCalled(),
    },
  ];

  it.each(rows)("must not reach org B via $route on org A's path", async ({ attempt, rejection = notFound, unchanged }) => {
    // The channel resolves inside the URL's organization, also for the insider who holds a role in org B.
    for (const attacker of [tenant, insider]) await expectRejection(await attempt(attacker), rejection.status, rejection.type);
    await unchanged?.();
  });

  it("must not delete org B's attachment via a batch on org A's path that also lists the caller's own", async () => {
    for (const attacker of [tenant, insider]) {
      const own = generateId();
      const created = await call(batchCreateAttachments, {
        path: { organizationId: tenant.organization.id },
        body: [attachmentBody(own, plan)],
        headers: headers(attacker),
      });
      expect(created.response.status).toBe(201);

      const deleted = await call(batchDeleteAttachments, {
        path: { organizationId: tenant.organization.id },
        body: { ids: [own, attachmentB.id], stx: { mutationId: generateId(), sourceId: 'cross-org' } },
        headers: headers(attacker),
      });
      expect(deleted.response.status).toBe(200);
      expect(dataOf(deleted).rejectedIds).toEqual([attachmentB.id]);
      expect((await attachmentRow(own)).deletedAt).not.toBeNull();
      expect((await attachmentRow(attachmentB.id)).deletedAt).toBeNull();
    }
  });

  it("must not update org B's attachment, or one the caller may not update, via a batch that also lists the caller's own", async () => {
    // The admin's own row: the member reads it but may update only its own.
    const adminOwned = generateId();
    const path = { organizationId: tenant.organization.id };
    expect((await call(batchCreateAttachments, { path, body: [attachmentBody(adminOwned, plan)], headers: headers(tenant) })).response.status).toBe(
      201,
    );
    const adminOwnedName = (await attachmentRow(adminOwned)).name;

    for (const [attacker, rejected] of [
      [tenant, [attachmentB.id]],
      [insider, [adminOwned, attachmentB.id]],
    ] as const) {
      const own = generateId();
      const created = await call(batchCreateAttachments, { path, body: [attachmentBody(own, plan)], headers: headers(attacker) });
      expect(created.response.status).toBe(201);

      const updated = await call(batchUpdateAttachments, {
        path,
        body: [own, ...rejected].map((id) => ({ id, ops: { name: 'Renamed by a batch' }, stx: renameStx() })),
        headers: headers(attacker),
      });
      expect(updated.response.status).toBe(200);
      expect(dataOf(updated).rejectedIds).toEqual(rejected);
      expect((await attachmentRow(own)).name).toBe('Renamed by a batch');
    }
    expect((await attachmentRow(adminOwned)).name).toBe(adminOwnedName);
    expect((await attachmentRow(attachmentB.id)).name).toBe(attachmentB.name);
  });

  it('must not reach a user outside a shared organization via getUser or listUsers', async () => {
    const one = await call(getUser, { path: { userId: userB.id }, headers: headers(tenant) });
    await expectRejection(one, 403, 'forbidden');
    const listedFor = async (as: Session) => {
      const listed = await call(listUsers, { headers: headers(as) });
      expect(listed.response.status).toBe(200);
      return dataOf(listed).results.map((user) => user.id);
    };
    expect(await listedFor(tenant)).not.toContain(userB.id);

    // Positive control: the insider shares org B with user B.
    expect((await call(getUser, { path: { userId: userB.id }, headers: headers(insider) })).response.status).toBe(200);
    expect(await listedFor(insider)).toContain(userB.id);
  });

  it("must not serve org B's attachment on org A's path from a cache its own path warmed", async () => {
    // The insider reads the attachment on org B's path, which warms the cache.
    const own = await call(getAttachment, {
      path: { organizationId: orgB.id, attachmentId: attachmentB.id },
      headers: headers(insider),
    });
    expect(own.response.status).toBe(200);

    const { response, error } = await call(getAttachment, {
      path: { organizationId: tenant.organization.id, attachmentId: attachmentB.id },
      headers: headers(insider),
    });
    await expectRejection({ response, error }, 404, 'not_found');
  });

  it('reaches each organization on its own path (positive control)', async () => {
    for (const path of [{ organizationId: orgB.id }, { organizationId: tenant.organization.id }]) {
      expect((await call(listAttachments, { path, headers: headers(insider) })).response.status).toBe(200);
    }
    const { response } = await call(getOrganization, { path: { organizationId: orgB.id }, headers: headers(userB) });
    expect(response.status).toBe(200);
  });
});
