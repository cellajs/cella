// review:unreviewed

import { and, eq, ne, sql } from 'drizzle-orm';
import type { ChannelEntityType } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { deleteMyMembership } from '#/modules/me/me-queries';
import type { MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { deleteMembershipsByIds, findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { planInvites } from '#/modules/memberships/operations/plan-invites';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { membershipActorVars } from '#/permissions/access';
import { adminRole, memberRole } from '../fixtures';
import { createOrganizationAdminUser, createTestOrganization, maintenanceDb } from '../helpers';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

// The template's menu nests no channel: this fixture nests a section under a fixture level, as an app's `menuStructure` does.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  return {
    ...actual,
    menuParentType: (channelType: string) => (channelType === 'section' ? 'fixtureLevel' : null),
    menuNestedTypes: (channelType: string) => (channelType === 'fixtureLevel' ? ['section'] : []),
    appConfig: { ...actual.appConfig, entityIdColumnKeys: { ...actual.appConfig.entityIdColumnKeys, fixtureLevel: 'fixtureLevelId' } },
  };
});

// Membership and invitation rows carry their fixture level's id, as an app's do: `beforeAll` adds the column.
vi.mock('#/db/utils/channel-relation-columns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/db/utils/channel-relation-columns')>();
  const { uuid } = await import('drizzle-orm/pg-core');
  return { ...actual, membershipChannelColumns: () => ({ ...actual.membershipChannelColumns(), fixtureLevelId: uuid() }) };
});

/**
 * A person enters a nested channel only as a member of its menu parent. Whoever manages the section reaches no section
 * membership for someone outside the fixture level: not by an add, an accepted invitation, a creation or a launch, which all
 * insert through `insertMemberships`, and the invite plan mails them nothing. Losing the fixture level ends the section too.
 */
describe('a nested channel takes only members of its menu parent', () => {
  let org: OrganizationModel;
  let channelIdCheck: string;
  const fixtureLevelId = generateId();
  let section: MembershipChannel;

  // The template declares no fixture level or section type: the `channel_id` check is off and `fixture_level_id` on until the rows are gone.
  beforeAll(async () => {
    const { rows } = await maintenanceDb.execute<{ definition: string }>(
      sql`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'memberships_channel_id_check'`,
    );
    channelIdCheck = rows[0].definition;
    await maintenanceDb.execute(sql`ALTER TABLE memberships DROP CONSTRAINT memberships_channel_id_check`);
    for (const table of ['memberships', 'invitations'])
      await maintenanceDb.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS fixture_level_id uuid`));
    org = await createTestOrganization();
    // Test mock: a section row the hierarchy does not type, carrying its fixture level's id as an app's row does.
    section = {
      entityType: 'section',
      id: generateId(),
      organizationId: org.id,
      tenantId: org.tenantId,
      fixtureLevelId,
    } as unknown as MembershipChannel;
  });

  afterAll(async () => {
    await clearSecurityTestData();
    await maintenanceDb.execute(sql.raw(`ALTER TABLE memberships ADD CONSTRAINT memberships_channel_id_check ${channelIdCheck}`));
    for (const table of ['memberships', 'invitations'])
      await maintenanceDb.execute(sql.raw(`ALTER TABLE ${table} DROP COLUMN IF EXISTS fixture_level_id`));
  });

  const orgMember = async (name: string, role = memberRole) =>
    createOrganizationAdminUser(`menu-parent-${name}-${generateId()}@example.com`, org.id, role, org.tenantId);

  const join = async (userId: string, channelType: 'fixtureLevel' | 'section', channelId: string) => {
    const id = generateId();
    await db.execute(sql`
      INSERT INTO memberships (id, tenant_id, organization_id, user_id, channel_type, channel_id, fixture_level_id, role, display_order, created_by)
      VALUES (${id}, ${org.tenantId}, ${org.id}, ${userId}, ${channelType}, ${channelId}, ${fixtureLevelId}, ${memberRole}, 2, ${userId})
    `);
    return id;
  };
  const joinFixtureLevel = (userId: string) => join(userId, 'fixtureLevel', fixtureLevelId);

  const insertInSection = (userIds: string[]) =>
    db.transaction((tx) =>
      insertMemberships({ var: { db: tx } }, { items: userIds.map((userId) => ({ userId, role: memberRole, entity: section, createdBy: userId })) }),
    );

  it('refuses a section membership for someone outside the fixture level, alone or beside a fixture level member, and inserts nothing', async () => {
    const outsider = await orgMember('outsider');
    const insider = await orgMember('insider');
    await joinFixtureLevel(insider.id);

    for (const userIds of [[outsider.id], [insider.id, outsider.id]]) {
      await expect(insertInSection(userIds)).rejects.toMatchObject({ status: 403, type: 'parent_membership_required', entityType: 'fixtureLevel' });
    }
    expect(await db.select().from(membershipsTable).where(eq(membershipsTable.channelId, section.id))).toHaveLength(0);
  });

  it('plans no invitation, draft or sent, for an organization member outside the fixture level or an address no account holds', async () => {
    const inviter = await orgMember('inviter', adminRole);
    const outsider = await orgMember('planned-outsider');
    const insider = await orgMember('planned-insider');
    await joinFixtureLevel(insider.id);
    const unknown = `menu-parent-unknown-${generateId()}@example.com`;
    const ctx = {
      var: {
        db,
        organizationId: org.id,
        ...membershipActorVars(inviter.id, await findMembershipsByUserIds({ var: { db } }, { userIds: [inviter.id] })),
      },
    };

    for (const draft of [false, true]) {
      const plan = await planInvites(ctx, {
        emails: [outsider.email, unknown, insider.email],
        entity: section,
        channelType: 'section' as ChannelEntityType,
        draft,
      });
      expect(plan.map(({ email, outcome }) => ({ email, outcome }))).toEqual([
        { email: outsider.email, outcome: 'outside_parent' },
        { email: unknown, outcome: 'outside_parent' },
        // Rightful: a fixture level member the inviter sees joins at once, or on publish.
        { email: insider.email, outcome: draft ? 'invite' : 'add' },
      ]);
    }
  });

  it('ends the section membership with the fixture level membership, whether an admin removes it or its holder leaves', async () => {
    const nestedMember = async (name: string) => {
      const { id: userId } = await orgMember(name);
      return { userId, fixtureLevel: await joinFixtureLevel(userId), section: await join(userId, 'section', section.id) };
    };
    const heldBelowOrganization = (userId: string) =>
      db
        .select({ id: membershipsTable.id })
        .from(membershipsTable)
        .where(and(eq(membershipsTable.userId, userId), ne(membershipsTable.channelType, 'organization')));

    const removed = await nestedMember('removed');
    const ended = await deleteMembershipsByIds({ var: { db, organizationId: org.id } }, { rows: [{ id: removed.fixtureLevel }] });
    // Every ended row reaches `afterMembershipsRemoved`: the section's stops streaming with the fixture level's.
    expect(ended.map(({ id }) => id).sort()).toEqual([removed.fixtureLevel, removed.section].sort());
    expect(await heldBelowOrganization(removed.userId)).toEqual([]);

    const leaver = await nestedMember('leaver');
    await deleteMyMembership({ var: { db } }, { userId: leaver.userId, channelType: 'fixtureLevel' as ChannelEntityType, channelId: fixtureLevelId });
    expect(await heldBelowOrganization(leaver.userId)).toEqual([]);
  });

  it('ends an organization membership the fixture level brought along with it, in the same write', async () => {
    const broughtAlong = async (name: string) => {
      const { id: userId } = await orgMember(name);
      const seat = and(eq(membershipsTable.userId, userId), eq(membershipsTable.channelType, 'organization'));
      const [{ id: seatId }] = await db.update(membershipsTable).set({ broughtAlong: true }).where(seat).returning({ id: membershipsTable.id });
      return { userId, seatId, fixtureLevel: await joinFixtureLevel(userId) };
    };

    const removed = await broughtAlong('brought-removed');
    const ended = await deleteMembershipsByIds({ var: { db, organizationId: org.id } }, { rows: [{ id: removed.fixtureLevel }] });
    expect(ended.map(({ id }) => id).sort()).toEqual([removed.fixtureLevel, removed.seatId].sort());

    const leaver = await broughtAlong('brought-leaver');
    await deleteMyMembership({ var: { db } }, { userId: leaver.userId, channelType: 'fixtureLevel' as ChannelEntityType, channelId: fixtureLevelId });
    expect(await findMembershipsByUserIds({ var: { db } }, { userIds: [removed.userId, leaver.userId] })).toEqual([]);
  });
});
