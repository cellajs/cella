// review:unreviewed

import { eq } from 'drizzle-orm';
import { acceptInvitation, batchDeleteMembers, leaveMembership } from 'sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '#/core/error';
import { baseDb as db } from '#/db/db';
import { onMutation } from '#/lib/mutation-bus';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { adminRole, defaultHeaders, memberRole } from './fixtures';
import { createTestOrganization, createTestSession, createTestUser, emailsTo, expectRefusal } from './helpers';
import { createInvitation, inviteToOrganization } from './invitations/helpers';
import { clearSecurityTestData, createFactorOrgUser, createOrgUser, orgMembershipOf } from './security/helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

type MembershipEvent = 'membership.created' | 'membership.deleted' | 'invitation.created';

/** An app states who may join or leave a channel in handlers of these events: each runs in the write it can refuse. */
describe('membership events', async () => {
  const call = await createAppClient();
  const handled: { event: MembershipEvent; ids: string[] }[] = [];
  let refusing: MembershipEvent | null = null;

  const handle = (event: MembershipEvent, rows: { id: string }[]) => {
    handled.push({ event, ids: rows.map(({ id }) => id) });
    if (refusing === event) throw new AppError(403, 'forbidden', 'warn', { entityType: 'user' });
  };
  onMutation('membership.created', async (_ctx, { after = [] }) => handle('membership.created', after));
  onMutation('membership.deleted', async (_ctx, { before = [] }) => handle('membership.deleted', before));
  onMutation('invitation.created', async (_ctx, { after = [] }) => handle('invitation.created', after));

  const idsOf = (event: MembershipEvent) => handled.filter((entry) => entry.event === event).flatMap(({ ids }) => ids);
  const membershipsOf = (userId: string) => db.select().from(membershipsTable).where(eq(membershipsTable.userId, userId));

  afterEach(async () => {
    refusing = null;
    handled.length = 0;
    await clearSecurityTestData();
  });

  it('hands an accepted invitation its membership, and a refusal keeps the invitation', async () => {
    const organization = await createTestOrganization();
    const invited = await createTestUser('event-invited@security-test.com');
    const { invitation } = await createInvitation({ organization, email: invited.email, userId: invited.id });
    const headers = { ...defaultHeaders, Cookie: await createTestSession(invited) };
    const accept = () => call(acceptInvitation, { path: { invitationId: invitation.id }, headers });

    refusing = 'membership.created';
    await expectRefusal(await accept(), 403, 'forbidden');
    expect(await membershipsOf(invited.id)).toEqual([]);
    expect(await db.select().from(invitationsTable).where(eq(invitationsTable.id, invitation.id))).toHaveLength(1);

    refusing = null;
    handled.length = 0;
    expect((await accept()).response.status).toBe(200);
    expect(idsOf('membership.created')).toEqual((await membershipsOf(invited.id)).map(({ id }) => id));
  });

  it('hands an invite its invitation, and a refusal stores and emails nothing', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrgUser(call, organization.tenantId, organization.id, 'event-inviter', adminRole);
    const email = 'event-address@security-test.com';
    const invitationsTo = () => db.select().from(invitationsTable).where(eq(invitationsTable.email, email));

    refusing = 'invitation.created';
    await expectRefusal(await inviteToOrganization(organization, [email], memberRole, admin.sessionCookie), 403, 'forbidden');
    expect(await invitationsTo()).toEqual([]);
    expect(emailsTo(email)).toEqual([]);

    refusing = null;
    handled.length = 0;
    expect((await inviteToOrganization(organization, [email], memberRole, admin.sessionCookie)).response.status).toBe(200);
    expect(idsOf('invitation.created')).toEqual((await invitationsTo()).map(({ id }) => id));
  });

  it('hands a removal and a leave their membership, and a refusal keeps it', async () => {
    const organization = await createTestOrganization();
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    const channel = { channelId: organization.id, channelType: 'organization' as const };
    const admin = await createFactorOrgUser(call, organization.tenantId, organization.id, 'event-admin', adminRole);
    const removed = await createOrgUser(call, organization.tenantId, organization.id, 'event-removed', memberRole);
    const leaver = await createOrgUser(call, organization.tenantId, organization.id, 'event-leaver', memberRole);
    const remove = () =>
      call(batchDeleteMembers, { path, query: channel, body: { ids: [removed.id] }, headers: { ...defaultHeaders, Cookie: admin.sessionCookie } });
    const leave = () => call(leaveMembership, { body: channel, headers: { ...defaultHeaders, Cookie: leaver.sessionCookie } });
    const held = [await orgMembershipOf(removed.id, organization.id), await orgMembershipOf(leaver.id, organization.id)];

    refusing = 'membership.deleted';
    await expectRefusal(await remove(), 403, 'forbidden');
    await expectRefusal(await leave(), 403, 'forbidden');
    expect(await orgMembershipOf(removed.id, organization.id)).toBeDefined();
    expect(await orgMembershipOf(leaver.id, organization.id)).toBeDefined();

    refusing = null;
    handled.length = 0;
    expect((await remove()).response.status).toBe(200);
    expect((await leave()).response.status).toBe(204);
    expect(idsOf('membership.deleted')).toEqual(held.map(({ id }) => id));
  });
});
