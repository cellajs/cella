import { and, eq, inArray, sql } from 'drizzle-orm';
import type { MenuSection } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { ltiContextMembershipsTable, ltiContextsTable } from '#/modules/auth/flows/lti/lti-contexts-db';
import { applyLtiRole } from '#/modules/auth/flows/lti/operations/admit-lti-person';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { endBroughtAlongMemberships } from '#/modules/memberships/operations/end-brought-along-memberships';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { adminRole, memberRole } from './fixtures';
import { adminDb, createOrganizationAdminUser, createTestOrganization, createTestSession, createTestUser } from './helpers';
import { inviteToOrganization } from './invitations/helpers';
import { clearSecurityTestData } from './security/helpers';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

// The menu nests sections under a course, and a project sits below the organization outside the menu. The template
// declares none of these types: a fixture of the shape `menuStructure` gives them in an app.
const sections = [{ entityType: 'course', subentityType: 'section' }] as unknown as MenuSection[];

describe('endBroughtAlongMemberships', () => {
  let org: OrganizationModel;
  let people = 0;
  let channelIdCheck: string;

  // The rows below the organization are of types this worker's database does not know: the file lifts the check on
  // `channel_id`, adds the `course_id` column a section's row names its course in, and restores both once the rows are gone.
  beforeAll(async () => {
    const { rows } = await adminDb.execute<{ definition: string }>(
      sql`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'memberships_channel_id_check'`,
    );
    channelIdCheck = rows[0].definition;
    await adminDb.execute(sql`ALTER TABLE memberships DROP CONSTRAINT memberships_channel_id_check`);
    await adminDb.execute(sql`ALTER TABLE memberships ADD COLUMN course_id uuid`);
    org = await createTestOrganization();
  });

  afterAll(async () => {
    await clearSecurityTestData();
    await adminDb.execute(sql`ALTER TABLE memberships DROP COLUMN course_id`);
    await adminDb.execute(sql.raw(`ALTER TABLE memberships ADD CONSTRAINT memberships_channel_id_check ${channelIdCheck}`));
  });

  interface Row {
    channelType: string;
    channelId?: string;
    broughtAlong?: boolean;
    courseId?: string;
    role?: string;
    /** The file's organization when left out. */
    organization?: OrganizationModel;
  }

  /** Inserts one membership of the user in the organization; the organization's own row takes its id. */
  const insertRow = async (
    userId: string,
    { organization = org, channelType, channelId = organization.id, broughtAlong = false, courseId, role = memberRole }: Row,
  ) => {
    const id = generateId();
    await db.execute(sql`
      INSERT INTO memberships (id, tenant_id, organization_id, user_id, channel_type, channel_id, role, display_order, brought_along, created_by, course_id)
      VALUES (${id}, ${organization.tenantId}, ${organization.id}, ${userId}, ${channelType}, ${channelId}, ${role}, 1, ${broughtAlong}, ${userId}, ${courseId ?? null})
    `);
    return id;
  };

  /** A person with an organization membership, marked as brought along or given directly. */
  const person = async (seatBroughtAlong: boolean, seat: Pick<Row, 'organization' | 'role'> = {}) => {
    const { id: userId, email } = await createTestUser(`brought-along-${++people}@example.com`);
    const seatId = await insertRow(userId, { ...seat, channelType: 'organization', broughtAlong: seatBroughtAlong });
    return { userId, email, seatId };
  };

  const end = (userIds?: string[], organization = org) => endBroughtAlongMemberships({ organizationId: organization.id, userIds }, sections);

  const remove = (ids: string[]) => db.delete(membershipsTable).where(inArray(membershipsTable.id, ids));

  const heldIds = async (userId: string) => {
    const rows = await db
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.organizationId, org.id)));
    return rows.map(({ id }) => id).sort();
  };

  const isMarked = async (id: string) =>
    (await db.select({ broughtAlong: membershipsTable.broughtAlong }).from(membershipsTable).where(eq(membershipsTable.id, id)))[0]?.broughtAlong;

  it('makes a brought-along organization membership direct when a manager invites its holder, who then keeps it', async () => {
    const inviter = await createOrganizationAdminUser(`inviter-${++people}@example.com`, org.id, undefined, org.tenantId);
    const { userId, email, seatId } = await person(true);
    const project = await insertRow(userId, { channelType: 'project', channelId: generateId() });

    const { data } = await inviteToOrganization(org, [email], memberRole, await createTestSession(inviter));
    expect(data).toMatchObject({ outcomes: [{ email, outcome: 'member', role: memberRole }] });
    expect(await isMarked(seatId)).toBe(false);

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
      { organization: org, contextId: context.id, listed: false, channel: org, userId, seat, role: memberRole, by: userId },
    );
    expect(await isMarked(seatId)).toBe(false);
    const records = await db.select().from(ltiContextMembershipsTable).where(eq(ltiContextMembershipsTable.membershipId, seatId));
    expect(records.map((record) => record.contextId)).toEqual([context.id]);

    await remove([project]);
    expect(await end([userId])).toEqual([]);
    expect(await heldIds(userId)).toEqual([seatId]);
  });

  it("keeps a brought-along organization membership that is the organization's last admin, unmarked, and ends another person's", async () => {
    const organization = await createTestOrganization();
    const admin = await person(true, { organization, role: adminRole });
    const member = await person(true, { organization });
    const projectId = generateId();
    await remove([
      await insertRow(admin.userId, { organization, channelType: 'project', channelId: projectId }),
      await insertRow(member.userId, { organization, channelType: 'project', channelId: projectId }),
    ]);

    expect(await end([admin.userId, member.userId], organization)).toEqual([member.seatId]);
    expect(await isMarked(admin.seatId)).toBe(false);
    expect(await isMarked(member.seatId)).toBeUndefined();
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

  it('ends a carried course membership with the last section under it, and the organization membership with the last membership below', async () => {
    const { userId, seatId } = await person(true);
    const [courseA, courseB] = [generateId(), generateId()];
    const carriedA = await insertRow(userId, { channelType: 'course', channelId: courseA, broughtAlong: true });
    const carriedB = await insertRow(userId, { channelType: 'course', channelId: courseB, broughtAlong: true });
    const [a1, a2, b1] = [
      await insertRow(userId, { channelType: 'section', channelId: generateId(), courseId: courseA }),
      await insertRow(userId, { channelType: 'section', channelId: generateId(), courseId: courseA }),
      await insertRow(userId, { channelType: 'section', channelId: generateId(), courseId: courseB }),
    ];
    const project = await insertRow(userId, { channelType: 'project', channelId: generateId() });

    await remove([a1]);
    expect(await end([userId])).toEqual([]);

    // A section under another course keeps nothing of this one.
    await remove([a2]);
    expect(await end([userId])).toEqual([carriedA]);

    // A project is no menu child of a course: it keeps the organization membership alone.
    await remove([b1]);
    expect(await end([userId])).toEqual([carriedB]);
    expect(await heldIds(userId)).toEqual([seatId, project].sort());

    await remove([project]);
    expect(await end([userId])).toEqual([seatId]);
  });

  it('ends a carried course membership and the organization membership in one pass when the last section goes', async () => {
    const { userId, seatId } = await person(true);
    const courseId = generateId();
    const carried = await insertRow(userId, { channelType: 'course', channelId: courseId, broughtAlong: true });
    await remove([await insertRow(userId, { channelType: 'section', channelId: generateId(), courseId })]);

    expect(await end([userId])).toEqual([carried, seatId]);
  });

  it('keeps a course membership given directly after its last section goes, and the organization membership it holds', async () => {
    const { userId, seatId } = await person(true);
    const courseId = generateId();
    const course = await insertRow(userId, { channelType: 'course', channelId: courseId });
    await remove([await insertRow(userId, { channelType: 'section', channelId: generateId(), courseId })]);

    expect(await end([userId])).toEqual([]);
    expect(await heldIds(userId)).toEqual([seatId, course].sort());
  });

  it("ends every brought-along row nothing holds any more when no user is named, as after a channel's delete, in that organization alone", async () => {
    const organization = await createTestOrganization();
    const elsewhere = await person(true);
    const alone = await person(true, { organization });
    const nested = await person(true, { organization });
    const carried = await insertRow(nested.userId, { organization, channelType: 'course', channelId: generateId(), broughtAlong: true });
    const held = await person(true, { organization });
    await insertRow(held.userId, { organization, channelType: 'project', channelId: generateId() });
    const direct = await person(false, { organization });

    expect((await end(undefined, organization)).sort()).toEqual([alone.seatId, nested.seatId, carried].sort());
    expect(await isMarked(elsewhere.seatId)).toBe(true);
    expect(await isMarked(held.seatId)).toBe(true);
    expect(await isMarked(direct.seatId)).toBe(false);
  });

  it('ends the row once both of two removals that commit together are in, whichever check runs last', async () => {
    const { userId, seatId } = await person(true);
    const below = [
      await insertRow(userId, { channelType: 'project', channelId: generateId() }),
      await insertRow(userId, { channelType: 'project', channelId: generateId() }),
    ];
    await Promise.all(below.map((id) => db.transaction((tx) => tx.delete(membershipsTable).where(eq(membershipsTable.id, id)))));

    const ended = await Promise.all([end([userId]), end([userId])]);
    expect(ended.flat()).toEqual([seatId]);
    expect(await heldIds(userId)).toEqual([]);
  });
});
