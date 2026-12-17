// review:unreviewed

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { adminRole, memberRole } from '../fixtures';
import { createTestOrganization, rawJsonRequest } from '../helpers';
import { assumeMembersReadPeople } from '../members-read-people';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

assumeMembersReadPeople();

interface MemberRow {
  id: string;
  email: string;
  membership: Record<string, unknown>;
}

/** A members list shows hide, mute and menu order on the caller's row only: each member's settings are private. */
describe("A member's settings in the members list", async () => {
  const call = await createAppClient();
  let organization: { id: string; tenantId: string };
  let reader: { id: string; sessionCookie: string };
  let other: { id: string; sessionCookie: string };

  const listMembers = async (as: { sessionCookie: string }) => {
    const query = new URLSearchParams({ channelId: organization.id, channelType: 'organization' });
    const path = `/tenants/${organization.tenantId}/organizations/${organization.id}/members?${query}`;
    const { status, body } = await rawJsonRequest(path, as.sessionCookie);
    expect(status).toBe(200);
    return (body as { results: MemberRow[] }).results;
  };

  beforeAll(async () => {
    organization = await createTestOrganization();
    reader = await createOrgUser(call, organization.tenantId, organization.id, 'member-settings-reader', adminRole);
    other = await createOrgUser(call, organization.tenantId, organization.id, 'member-settings-other', memberRole);
    await db
      .update(membershipsTable)
      .set({ hidden: true, muted: true, displayOrder: 42 })
      .where(and(eq(membershipsTable.userId, other.id), eq(membershipsTable.channelId, organization.id)));
  });

  afterAll(async () => await clearSecurityTestData());

  it("must not show another member's hide, mute and order via getMembers", async () => {
    const items = await listMembers(reader);
    const otherRow = items.find((item) => item.id === other.id);
    expect(otherRow?.membership).toBeDefined();
    for (const field of ['hidden', 'muted', 'displayOrder']) expect(otherRow?.membership).not.toHaveProperty(field);
    // The rest of the membership stays: members see each other's role.
    expect(otherRow?.membership).toMatchObject({ userId: other.id, role: memberRole });
  });

  it("shows a plain member every member's email address: the directory is organization-wide", async () => {
    const admin = (await listMembers(other)).find((item) => item.id === reader.id);
    expect(admin?.email).toMatch(/@/);
  });

  it("shows the caller's own hide, mute and order (positive control)", async () => {
    const own = (await listMembers(other)).find((item) => item.id === other.id);
    expect(own?.membership).toMatchObject({ hidden: true, muted: true, displayOrder: 42 });
  });
});
