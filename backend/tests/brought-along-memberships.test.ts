// review:unreviewed

import { and, eq, inArray, sql } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { ltiContextMembershipsTable, ltiContextsTable } from '#/modules/auth/flows/lti/lti-contexts-db';
import { applyLtiRole } from '#/modules/auth/flows/lti/operations/provision-lti-person';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { endBroughtAlongMemberships } from '#/modules/memberships/memberships-queries';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { getIsoDate } from '#/utils/iso-date';
import { adminRole, memberRole } from './fixtures';
import { createOrganizationAdminUser, createTestOrganization, createTestSession, createTestUser, maintenanceDb } from './helpers';
import { inviteToOrganization } from './invitations/helpers';
import { clearSecurityTestData } from './security/helpers';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

describe('endBroughtAlongMemberships', () => {
  let org: OrganizationModel;
  let people = 0;
  let channelIdCheck: string;

  // The template declares no project type: the `channel_id` check is off until the rows are gone.
  beforeAll(async () => {
    const { rows } = await maintenanceDb.execute<{ definition: string }>(
      sql`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'memberships_channel_id_check'`,
    );
    channelIdCheck = rows[0].definition;
    await maintenanceDb.execute(sql`ALTER TABLE memberships DROP CONSTRAINT memberships_channel_id_check`);
    org = await createTestOrganization();
  });

  afterAll(async () => {
    await clearSecurityTestData();
    await maintenanceDb.execute(sql.raw(`ALTER TABLE memberships ADD CONSTRAINT memberships_channel_id_check ${channelIdCheck}`));
  });

  interface Row {
    channelType: string;
    channelId?: string;
    broughtAlong?: boolean;
    role?: string;
    organization?: OrganizationModel;
  }

  const insertRow = async (
    userId: string,
    { organization = org, channelType, channelId = organization.id, broughtAlong = false, role = memberRole }: Row,
  ) => {
    const id = generateId();
    await db.execute(sql`
      INSERT INTO memberships (id, tenant_id, organization_id, user_id, channel_type, channel_id, role, display_order, brought_along, created_by)
      VALUES (${id}, ${organization.tenantId}, ${organization.id}, ${userId}, ${channelType}, ${channelId}, ${role}, 1, ${broughtAlong}, ${userId})
    `);
    return id;
  };

  const person = async (seatBroughtAlong: boolean, seat: Pick<Row, 'organization' | 'role'> = {}) => {
    const { id: userId, email } = await createTestUser(`brought-along-${++people}@example.com`);
    const seatId = await insertRow(userId, { ...seat, channelType: 'organization', broughtAlong: seatBroughtAlong });
    return { userId, email, seatId };
  };

  const end = async (userIds?: string[], organization = org) =>
    (await endBroughtAlongMemberships({ var: { db } }, { organizationId: organization.id, userIds })).map(({ id }) => id);

  const remove = (ids: string[]) => db.delete(membershipsTable).where(inArray(membershipsTable.id, ids));

  const heldIds = async (userId: string) => {
    const rows = await db
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.organizationId, org.id)));
    return rows.map(({ id }) => id).sort();
  };

  const isBroughtAlong = async (id: string) =>
    (await db.select({ broughtAlong: membershipsTable.broughtAlong }).from(membershipsTable).where(eq(membershipsTable.id, id)))[0]?.broughtAlong;

  it('makes a brought-along organization membership direct when a manager invites its holder, who then keeps it', async () => {
    const inviter = await createOrganizationAdminUser(`inviter-${++people}@example.com`, org.id, undefined, org.tenantId);
    const { userId, email, seatId } = await person(true);
    const project = await insertRow(userId, { channelType: 'project', channelId: generateId() });

    const { data } = await inviteToOrganization(org, [email], memberRole, await createTestSession(inviter));
    expect(data).toMatchObject({ outcomes: [{ email, outcome: 'member', role: memberRole }] });
    expect(await isBroughtAlong(seatId)).toBe(false);

    await remove([project]);
    expect(await end([userId])).toEqual([]);
    expect(await heldIds(userId)).toEqual([seatId]);
  });

  it("makes a brought-along membership direct when a launch from its channel's own LTI context admits its holder at the same role", async () => {
    const { userId, seatId } = await person(true);
    const project = await insertRow(userId, { channelType: 'project', channelId: generateId() });
    const [context] = await db
      .insert(ltiContextsTable)
      .values({
        tenantId: org.tenantId,
        organizationId: org.id,
        issuer: 'https://lms.example.com',
        contextId: generateId(),
        channelType: 'organization',
        channelId: org.id,
        createdBy: userId,
      })
      .returning();

    const seat = { id: seatId, role: memberRole, broughtAlong: true };
    await applyLtiRole(
      { var: { db } },
      {
        organization: org,
        contextId: context.id,
        channel: org,
        userId,
        seat,
        role: memberRole,
        provisioning: { via: 'launch', signedInAt: getIsoDate() },
      },
    );
    expect(await isBroughtAlong(seatId)).toBe(false);
    const records = await db.select().from(ltiContextMembershipsTable).where(eq(ltiContextMembershipsTable.membershipId, seatId));
    expect(records.map((record) => record.contextId)).toEqual([context.id]);

    await remove([project]);
    expect(await end([userId])).toEqual([]);
    expect(await heldIds(userId)).toEqual([seatId]);
  });

  it("keeps a brought-along organization membership that is the organization's last admin, made direct, and ends another person's", async () => {
    const organization = await createTestOrganization();
    const admin = await person(true, { organization, role: adminRole });
    const member = await person(true, { organization });
    const projectId = generateId();
    await remove([
      await insertRow(admin.userId, { organization, channelType: 'project', channelId: projectId }),
      await insertRow(member.userId, { organization, channelType: 'project', channelId: projectId }),
    ]);

    expect(await end([admin.userId, member.userId], organization)).toEqual([member.seatId]);
    expect(await isBroughtAlong(admin.seatId)).toBe(false);
    expect(await isBroughtAlong(member.seatId)).toBeUndefined();
  });

  it("keeps a direct organization membership after its holder's last project goes, and ends a brought-along one, once", async () => {
    const direct = await person(false);
    const along = await person(true);
    const projectId = generateId();
    const projects = [await insertRow(direct.userId, { channelType: 'project', channelId: projectId })];
    projects.push(await insertRow(along.userId, { channelType: 'project', channelId: projectId }));
    await remove(projects);

    expect(await end([direct.userId, along.userId])).toEqual([along.seatId]);
    expect(await heldIds(direct.userId)).toEqual([direct.seatId]);
    expect(await heldIds(along.userId)).toEqual([]);
    expect(await end([along.userId])).toEqual([]);
  });

  it("ends every brought-along row nothing holds any more when no user is named, as after a channel's delete, in that organization alone", async () => {
    const organization = await createTestOrganization();
    const elsewhere = await person(true);
    const alone = await person(true, { organization });
    const held = await person(true, { organization });
    await insertRow(held.userId, { organization, channelType: 'project', channelId: generateId() });
    const direct = await person(false, { organization });

    expect(await end(undefined, organization)).toEqual([alone.seatId]);
    expect(await isBroughtAlong(elsewhere.seatId)).toBe(true);
    expect(await isBroughtAlong(held.seatId)).toBe(true);
    expect(await isBroughtAlong(direct.seatId)).toBe(false);
  });

  it('ends the row in the later of two transactions that remove its last two memberships below at once', async () => {
    const { userId, seatId } = await person(true);
    const [first, second] = [
      await insertRow(userId, { channelType: 'project', channelId: generateId() }),
      await insertRow(userId, { channelType: 'project', channelId: generateId() }),
    ];
    const removeAndEnd = (id: string, meanwhile?: () => void) =>
      db.transaction(async (tx) => {
        await tx.delete(membershipsTable).where(eq(membershipsTable.id, id));
        meanwhile?.();
        return endBroughtAlongMemberships({ var: { db: tx } }, { organizationId: org.id, userIds: [userId] });
      });
    let later: ReturnType<typeof removeAndEnd> | undefined;

    const ended = await removeAndEnd(first, () => {
      later = removeAndEnd(second);
    });
    expect(ended).toEqual([]);
    expect((await later)?.map(({ id }) => id)).toEqual([seatId]);
    expect(await heldIds(userId)).toEqual([]);
  });
});
