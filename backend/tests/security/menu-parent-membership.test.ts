import { eq, sql } from 'drizzle-orm';
import type { ChannelEntityType } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import type { MembershipChannel } from '#/lib/module';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { planInvites } from '#/modules/memberships/operations/plan-invites';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { membershipActorVars } from '#/permissions/access';
import { adminRole, memberRole } from '../fixtures';
import { adminDb, createOrganizationAdminUser, createTestOrganization } from '../helpers';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

// The template's menu nests no channel: this fixture nests a section under a course, as an app's `menuStructure` does.
vi.mock('shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared')>()),
  menuParentType: (channelType: string) => (channelType === 'section' ? 'course' : null),
}));

/**
 * A person enters a nested channel only as a member of its menu parent. Whoever manages the section reaches no section
 * membership for someone outside the course: not by an add, an accepted invitation, a creation or a launch, which all
 * insert through `insertMemberships`, and the invite plan mails them nothing.
 */
describe('a nested channel takes only members of its menu parent', () => {
  let org: OrganizationModel;
  let channelIdCheck: string;
  const courseId = generateId();
  let section: MembershipChannel;

  // The template declares no course or section type: the `channel_id` check is off until the rows are gone.
  beforeAll(async () => {
    const { rows } = await adminDb.execute<{ definition: string }>(
      sql`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'memberships_channel_id_check'`,
    );
    channelIdCheck = rows[0].definition;
    await adminDb.execute(sql`ALTER TABLE memberships DROP CONSTRAINT memberships_channel_id_check`);
    org = await createTestOrganization();
    // Test mock: a section row the hierarchy does not type, carrying its course's id as an app's row does.
    section = { entityType: 'section', id: generateId(), organizationId: org.id, tenantId: org.tenantId, courseId } as unknown as MembershipChannel;
  });

  afterAll(async () => {
    await clearSecurityTestData();
    await adminDb.execute(sql.raw(`ALTER TABLE memberships ADD CONSTRAINT memberships_channel_id_check ${channelIdCheck}`));
  });

  const orgMember = async (name: string, role = memberRole) =>
    createOrganizationAdminUser(`menu-parent-${name}-${generateId()}@example.com`, org.id, role, org.tenantId);

  const joinCourse = (userId: string) =>
    db.execute(sql`
      INSERT INTO memberships (id, tenant_id, organization_id, user_id, channel_type, channel_id, role, display_order, created_by)
      VALUES (${generateId()}, ${org.tenantId}, ${org.id}, ${userId}, 'course', ${courseId}, ${memberRole}, 2, ${userId})
    `);

  const insertInSection = (userIds: string[]) =>
    db.transaction((tx) =>
      insertMemberships({ var: { db: tx } }, { items: userIds.map((userId) => ({ userId, role: memberRole, entity: section, createdBy: userId })) }),
    );

  it('refuses a section membership for someone outside the course, alone or beside a course member, and inserts nothing', async () => {
    const outsider = await orgMember('outsider');
    const insider = await orgMember('insider');
    await joinCourse(insider.id);

    for (const userIds of [[outsider.id], [insider.id, outsider.id]]) {
      await expect(insertInSection(userIds)).rejects.toMatchObject({ status: 403, type: 'parent_membership_required', entityType: 'course' });
    }
    expect(await db.select().from(membershipsTable).where(eq(membershipsTable.channelId, section.id))).toHaveLength(0);
  });

  it('plans no invitation, held or sent, for an organization member outside the course or an address no account holds', async () => {
    const inviter = await orgMember('inviter', adminRole);
    const outsider = await orgMember('planned-outsider');
    const insider = await orgMember('planned-insider');
    await joinCourse(insider.id);
    const unknown = `menu-parent-unknown-${generateId()}@example.com`;
    const ctx = {
      var: {
        db,
        organizationId: org.id,
        ...membershipActorVars(inviter.id, await findMembershipsByUserIds({ var: { db } }, { userIds: [inviter.id] })),
      },
    };

    for (const held of [false, true]) {
      const plan = await planInvites(ctx, {
        emails: [outsider.email, unknown, insider.email],
        entity: section,
        channelType: 'section' as ChannelEntityType,
        held,
      });
      expect(plan.map(({ email, outcome }) => ({ email, outcome }))).toEqual([
        { email: outsider.email, outcome: 'outside_parent' },
        { email: unknown, outcome: 'outside_parent' },
        // Rightful: a course member the inviter sees joins at once, or on publish.
        { email: insider.email, outcome: held ? 'invite' : 'add' },
      ]);
    }
  });
});
