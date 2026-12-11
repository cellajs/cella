// review status:unreviewed

import { listOrganizations } from 'sdk';
import { hierarchy } from 'shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { defaultHeaders, memberRole } from '../fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, expectRefusal, getUserByEmail, insertOrgMembership } from '../helpers';
import { assumeMembersReadPeople } from '../members-read-people';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

assumeMembersReadPeople();

// Member previews list the organization's top role: the viewer holds that role to appear in a preview.
const [previewedRole] = hierarchy.getRoles('organization');

type OrgList = {
  results: { id: string; included: { members?: { id: string }[]; counts?: unknown } }[];
  totalSize: number;
};

/** Another user's profile lists only the organizations where the viewer sees that user. */
describe("Another user's organizations, where the caller sees them (memberUserId)", async () => {
  const call = await createAppClient();
  let shared: { id: string; tenantId: string };
  let foreign: { id: string; tenantId: string };
  let target: { id: string; sessionCookie: string };
  let viewer: { id: string; email: string; sessionCookie: string };

  const listAs = (as: { sessionCookie: string }, memberUserId: string) =>
    call(listOrganizations, { query: { memberUserId, include: 'members,counts' }, headers: { ...defaultHeaders, Cookie: as.sessionCookie } });

  beforeAll(async () => {
    shared = await createTestOrganization();
    foreign = await createTestOrganization();
    target = await createOrgUser(call, shared.tenantId, shared.id, 'relatable-target', memberRole);
    viewer = await createOrgUser(call, shared.tenantId, shared.id, 'relatable-viewer', previewedRole);
    // The target is also a member of an organization in another tenant, which the viewer has no part in.
    await insertOrgMembership(target.id, foreign, { role: memberRole, displayOrder: 2 });
  });

  afterAll(async () => await clearSecurityTestData());

  const createOrgMembership = async (
    userId: string,
    org: { id: string; tenantId: string },
    role: typeof memberRole,
    displayOrder: number,
    hidden = false,
  ) => insertOrgMembership(userId, org, { role, displayOrder, hidden });

  it("must not list another tenant's organization via memberUserId", async () => {
    const { data, response } = await listAs(viewer, target.id);
    expect(response.status).toBe(200);
    const { results: items, totalSize: total } = data as OrgList;
    expect(items.map((org) => org.id)).toEqual([shared.id]);
    expect(total).toBe(1);
  });

  it('lists the shared organization with its members and counts, every one to the user, and to a system admin those it shares', async () => {
    const { data } = await listAs(viewer, target.id);
    const org = (data as OrgList).results.find((item) => item.id === shared.id);
    expect(org?.included.members?.map((member) => member.id)).toContain(viewer.id);
    expect(org?.included.counts).toBeDefined();

    const own = await listAs(target, target.id);
    expect((own.data as OrgList).results.map((o) => o.id).sort()).toEqual([shared.id, foreign.id].sort());

    // The system role finds the user but lists no organization the admin is no member of.
    const sysAdmin = await createSystemAdminUser('relatable-sysadmin@security-test.com');
    const adminSession = { sessionCookie: await createTestSession(sysAdmin) };
    expect(((await listAs(adminSession, target.id)).data as OrgList).results).toEqual([]);
    await insertOrgMembership(sysAdmin.id, shared, { role: memberRole, displayOrder: 1 });
    invalidateCache.user(sysAdmin.id);
    expect(((await listAs(adminSession, target.id)).data as OrgList).results.map((o) => o.id)).toEqual([shared.id]);
  });

  it('must not pass a malformed memberUserId to the database', async () => {
    const { baseApp } = await import('#/routes');
    // Raw requests: the SDK validates the query itself and would throw before the server is reached.
    const listRaw = (as: { sessionCookie: string }, memberUserId: string) =>
      baseApp.request(`/tenants/-/organizations?${new URLSearchParams({ memberUserId })}`, {
        headers: { ...defaultHeaders, Cookie: as.sessionCookie },
      });

    // Before any query, the schema refuses all but a user id, the caller's own slug included, for a system admin too.
    const junk = await listRaw(viewer, 'not-a-user-id');
    const [viewerRow] = await getUserByEmail(viewer.email);
    const ownSlug = await listRaw(viewer, viewerRow.slug);
    const sysAdmin = await createSystemAdminUser('relatable-malformed-sysadmin@security-test.com');
    const asAdmin = await listRaw({ sessionCookie: await createTestSession(sysAdmin) }, 'not-a-user-id');
    for (const answer of [junk, ownSlug, asAdmin]) await expectRefusal(answer, 400, 'form.invalid_format');
  });

  it("must not filter another user's list by their hidden rows or role via memberUserId", async () => {
    // Two more shared organizations, whose name order reverses the target's menu order.
    const alpha = await createTestOrganization({ name: 'Alpha shared' });
    const bravo = await createTestOrganization({ name: 'Bravo shared' });
    for (const org of [alpha, bravo]) {
      await createOrgMembership(viewer.id, org, memberRole, 1);
    }
    // The target hid Alpha, holds another role there, and put Bravo first in their menu.
    await createOrgMembership(target.id, alpha, previewedRole, 2, true);
    await createOrgMembership(target.id, bravo, memberRole, 1);
    // Rows written directly: drop the cached sessions the way a membership operation does.
    for (const user of [viewer, target]) invalidateCache.user(user.id);
    const pair = [alpha.id, bravo.id];

    const listFor = (query: Record<string, string>, as: { sessionCookie: string } = viewer) =>
      call(listOrganizations, { query: { memberUserId: target.id, ...query }, headers: { ...defaultHeaders, Cookie: as.sessionCookie } });
    const idsOf = (data: unknown) => (data as OrgList).results.map((org) => org.id).filter((id) => pair.includes(id));

    // The listed user's hidden rows and role are not the viewer's to filter on: refused, never dropped.
    const refused: Record<string, string>[] = [{ excludeHidden: 'true' }, { role: memberRole }];
    for (const query of refused) {
      const { data, error, response } = await listFor(query);
      await expectRefusal({ response, error }, 403, 'forbidden', JSON.stringify(query));
      expect(data).toBeUndefined();
    }

    // The menu-order default names the viewer's own menu; another user's list comes in name order.
    const byMenu = await listFor({ sort: 'displayOrder', order: 'asc' });
    expect(byMenu.response.status).toBe(200);
    expect(idsOf(byMenu.data)).toEqual(pair);

    // The user's own list does follow their hidden rows, role and menu order (positive control).
    expect(idsOf((await listFor({ excludeHidden: 'true' }, target)).data)).toEqual([bravo.id]);
    expect(idsOf((await listFor({ role: memberRole }, target)).data)).toEqual([bravo.id]);
    expect(idsOf((await listFor({ sort: 'displayOrder', order: 'asc' }, target)).data)).toEqual([bravo.id, alpha.id]);
  });

  it('must not list anything for a user who shares no organization', async () => {
    const stranger = await createOrgUser(call, foreign.tenantId, foreign.id, 'relatable-stranger', memberRole);
    const { error, response } = await listAs(stranger, viewer.id);
    await expectRefusal({ response, error }, 403, 'forbidden');
  });
});
