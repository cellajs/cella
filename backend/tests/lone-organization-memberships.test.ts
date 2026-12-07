import { and, eq, inArray, sql } from 'drizzle-orm';
import { type ChannelEntityType, createEntityHierarchy, createRoleRegistry, type EntityHierarchy, type EntityRole } from 'shared';
import { wideHierarchy } from 'shared/testing/wide-fixture';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { endLoneOrganizationMemberships } from '#/modules/memberships/operations/end-lone-organization-memberships';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { adminDb, createTestOrganization, createTestUser, insertOrgMembership } from './helpers';
import { clearSecurityTestData } from './security/helpers';

// Roles named apart from any app's: a project membership brings along the organization's `participant`.
const roles = createRoleRegistry(['admin', 'member', 'participant'] as const);
const seated = createEntityHierarchy(roles)
  .user()
  .organization({ roles: ['admin', 'member', 'participant'] })
  .channel('project', { parent: 'organization', roles: ['admin', 'member'], organizationRoles: { admin: 'participant', member: 'participant' } })
  .build();

describe('endLoneOrganizationMemberships', () => {
  let org: OrganizationModel;
  let people = 0;
  let channelIdCheck: string;

  // The rows below the organization are of `project`, a channel type this worker's database does not know, which its
  // check on `channel_id` refuses: the file lifts the check and puts it back once the rows are gone.
  beforeAll(async () => {
    const { rows } = await adminDb.execute<{ definition: string }>(
      sql`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'memberships_channel_id_check'`,
    );
    channelIdCheck = rows[0].definition;
    await adminDb.execute(sql`ALTER TABLE memberships DROP CONSTRAINT memberships_channel_id_check`);
    org = await createTestOrganization();
  });

  afterAll(async () => {
    await clearSecurityTestData();
    await adminDb.execute(sql.raw(`ALTER TABLE memberships ADD CONSTRAINT memberships_channel_id_check ${channelIdCheck}`));
  });

  /** A person with an organization membership at `orgRole` and one membership per project id below it. */
  const person = async (orgRole: string, projectIds: string[]) => {
    const user = await createTestUser(`lone-member-${++people}@example.com`);
    const [seat] = await insertOrgMembership(user.id, org, { role: orgRole as EntityRole, displayOrder: 1 }).returning({ id: membershipsTable.id });
    const below = projectIds.length
      ? await db
          .insert(membershipsTable)
          .values(
            projectIds.map((channelId) => ({
              id: generateId(),
              userId: user.id,
              tenantId: org.tenantId,
              organizationId: org.id,
              channelType: 'project' as ChannelEntityType,
              channelId,
              role: 'member' as EntityRole,
              displayOrder: 2,
              createdBy: user.id,
            })),
          )
          .returning({ id: membershipsTable.id, channelId: membershipsTable.channelId })
      : [];
    return { userId: user.id, seatId: seat.id, below };
  };

  const end = (userIds: string[], hierarchy: EntityHierarchy = seated) =>
    endLoneOrganizationMemberships({ organizationId: org.id, userIds }, hierarchy);

  const removeBelow = (ids: string[]) => db.delete(membershipsTable).where(inArray(membershipsTable.id, ids));

  const seatOf = async (userId: string) => {
    const [seat] = await db
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.channelId, org.id)));
    return seat?.id ?? null;
  };

  it('ends the participant row of someone whose only membership below went, and ends it once', async () => {
    const { userId, seatId, below } = await person('participant', [generateId()]);
    await removeBelow(below.map(({ id }) => id));

    expect(await end([userId])).toEqual([seatId]);
    expect(await seatOf(userId)).toBeNull();
    expect(await end([userId])).toEqual([]);
  });

  it('keeps it while another membership in the organization remains', async () => {
    const { userId, seatId, below } = await person('participant', [generateId(), generateId()]);
    await removeBelow([below[0].id]);

    expect(await end([userId])).toEqual([]);
    expect(await seatOf(userId)).toBe(seatId);
  });

  it("ends the lone participant rows among a deleted channel's members, and keeps the others", async () => {
    const [channelId, otherId] = [generateId(), generateId()];
    const lone = await person('participant', [channelId]);
    const elsewhere = await person('participant', [channelId, otherId]);
    const member = await person('member', [channelId]);
    await db.delete(membershipsTable).where(eq(membershipsTable.channelId, channelId));

    expect(await end([lone.userId, elsewhere.userId, member.userId])).toEqual([lone.seatId]);
    expect(await seatOf(elsewhere.userId)).toBe(elsewhere.seatId);
    expect(await seatOf(member.userId)).toBe(member.seatId);
  });

  it('never ends an admin or member row, lone as it is, nor the most privileged role a channel brings along', async () => {
    const admin = await person('admin', []);
    const member = await person('member', []);

    expect(await end([admin.userId, member.userId])).toEqual([]);
    // A wide project brings along the organization's admin role, which the organization's own admins hold too.
    expect(await end([admin.userId], wideHierarchy)).toEqual([]);
    expect(await seatOf(admin.userId)).toBe(admin.seatId);
    expect(await seatOf(member.userId)).toBe(member.seatId);
  });

  it('ends the row once both of two removals that commit together are in, whichever check runs last', async () => {
    const { userId, seatId, below } = await person('participant', [generateId(), generateId()]);
    await Promise.all(below.map(({ id }) => db.transaction((tx) => tx.delete(membershipsTable).where(eq(membershipsTable.id, id)))));

    const ended = await Promise.all([end([userId]), end([userId])]);
    expect(ended.flat()).toEqual([seatId]);
    expect(await seatOf(userId)).toBeNull();
  });
});
