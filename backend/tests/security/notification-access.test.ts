import { and, eq, inArray } from 'drizzle-orm';
import { batchCreateAttachments, type ListNotificationsResponse, listNotifications } from 'sdk';
import { publicReadGrants } from 'shared';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { baseDb as db } from '#/db/db';
import type { ProductActivityEvent } from '#/lib/activity-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { notificationPreferencesTable, notificationsTable } from '#/modules/notification/notification-db';
import { fanOutNotifications } from '#/modules/notification/operations/fan-out';
import { runDigest } from '#/modules/notification/operations/run-digest';
import { organizationsTable } from '#/modules/organization/organization-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import { adminDb, mailsTo } from '../helpers';
import { attachmentBody, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * Notifications were fanned out to readers, but access changes afterwards: a member who leaves the organization, or
 * stays but may no longer read an item, must not keep reading its current title and channel name through the inbox,
 * the digest or a mention mail, and a first digest must not reach back through the whole inbox.
 */
describe('Notification access', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own', delete: 'own' });
  const call = await createAppClient();
  let tenant: TestTenant;
  let leaver: { id: string; email: string; sessionCookie: string };
  let stayer: { id: string; email: string; sessionCookie: string };
  const attachmentIds = { secret: generateId(), old: generateId(), fresh: generateId(), mentioning: generateId() };

  const insertNotification = async (userId: string, subjectId: string, createdAt: Date) => {
    const [row] = await db
      .insert(notificationsTable)
      .values({
        createdAt: createdAt.toISOString(),
        userId,
        actorId: tenant.user.id,
        kind: 'mention',
        productType: 'attachment',
        subjectId,
        contextId: subjectId,
        channelId: tenant.organization.id,
        channelType: 'organization',
        organizationId: tenant.organization.id,
        tenantId: tenant.tenantId,
        activityId: `act:${generateId()}`,
      })
      .returning();
    return row;
  };

  /** The create of an attachment by the admin, as the bus delivers it to the fan-out. */
  const createdEvent = (subjectId: string): ProductActivityEvent =>
    // Test mock: the CDC worker fills the remaining columns; the fan-out reads only these.
    ({
      type: 'attachment.created',
      action: 'create',
      entityType: 'attachment',
      tenantId: tenant.tenantId,
      organizationId: tenant.organization.id,
      rows: [{ activityId: `act:${generateId()}`, actorId: tenant.user.id, changedFields: null, stx: null, rowData: { id: subjectId } }],
    }) as unknown as ProductActivityEvent;

  /** Fans out the admin's item that mentions both users, then forgets the rows it wrote. */
  const fanOutMention = async () => {
    onTestFinished(async () => void (await adminDb.delete(notificationsTable).where(eq(notificationsTable.subjectId, attachmentIds.mentioning))));
    await fanOutNotifications(createdEvent(attachmentIds.mentioning));
  };

  const inbox = async (as: { sessionCookie: string }) => {
    const { data, response } = await call(listNotifications, {
      query: { maxPageSize: 30 },
      headers: { ...defaultHeaders, Cookie: as.sessionCookie },
    });
    expect(response.status).toBe(200);
    return data as ListNotificationsResponse;
  };

  /** A digest run at noon UTC today, so the send hour has passed whenever the suite runs. */
  const noon = () => {
    const now = new Date();
    now.setUTCHours(12, 0, 0, 0);
    return now;
  };

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'notification-access');
    leaver = await createOrgUser(call, tenant.tenantId, tenant.organization.id, 'notification-leaver', memberRole);
    stayer = await createOrgUser(call, tenant.tenantId, tenant.organization.id, 'notification-stayer', memberRole);

    const home = await seedAttachmentHome({ id: tenant.organization.id, tenantId: tenant.tenantId }, tenant.user.id);
    for (const user of [leaver, stayer]) await joinAttachmentHome({ id: tenant.organization.id, tenantId: tenant.tenantId }, home, user.id);
    const { response } = await call(batchCreateAttachments, {
      path: { tenantId: tenant.tenantId, organizationId: tenant.organization.id },
      body: Object.values(attachmentIds).map((id) => attachmentBody(id, home)),
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });
    expect(response.status).toBe(201);
    await adminDb.update(attachmentsTable).set({ name: 'Old item' }).where(eq(attachmentsTable.id, attachmentIds.old));
    await adminDb.update(attachmentsTable).set({ name: 'Fresh item' }).where(eq(attachmentsTable.id, attachmentIds.fresh));
    const mentions = [
      {
        id: generateId(),
        type: 'paragraph',
        props: {},
        content: [leaver, stayer].map(({ id }) => ({ type: 'mention', props: { id, name: 'someone', slug: 'someone' } })),
        children: [],
      },
    ];
    await adminDb
      .update(attachmentsTable)
      .set({ name: 'Mentioning item', description: JSON.stringify(mentions) })
      .where(eq(attachmentsTable.id, attachmentIds.mentioning));

    const now = noon();
    // The leaver was told about an item while a member; a daily digest and mention mails are on for both users.
    await insertNotification(leaver.id, attachmentIds.secret, new Date(now.getTime() - HOUR));
    await insertNotification(stayer.id, attachmentIds.old, new Date(now.getTime() - 30 * DAY));
    await insertNotification(stayer.id, attachmentIds.fresh, new Date(now.getTime() - HOUR));
    await db.insert(notificationPreferencesTable).values([
      { userId: leaver.id, digest: 'daily' },
      { userId: stayer.id, digest: 'daily' },
    ]);

    // The leaver leaves; afterwards the item and the organization are renamed.
    await db.delete(membershipsTable).where(and(eq(membershipsTable.userId, leaver.id), eq(membershipsTable.organizationId, tenant.organization.id)));
    await adminDb.update(attachmentsTable).set({ name: 'Renamed secret plan' }).where(eq(attachmentsTable.id, attachmentIds.secret));
    await db
      .update(organizationsTable)
      .set({ name: 'Renamed organization', thumbnailUrl: 'https://example.com/organization.png' })
      .where(eq(organizationsTable.id, tenant.organization.id));
  });

  // Each test starts from unread, unmailed rows and users who never had a digest.
  beforeEach(async () => {
    const users = [leaver.id, stayer.id];
    await db.update(notificationsTable).set({ mailedAt: null, readAt: null }).where(inArray(notificationsTable.userId, users));
    await db.update(notificationPreferencesTable).set({ lastDigestAt: null }).where(inArray(notificationPreferencesTable.userId, users));
  });

  afterAll(async () => {
    await adminDb.delete(notificationsTable).where(inArray(notificationsTable.userId, [leaver.id, stayer.id]));
    await clearSecurityTestData();
  });

  it("must not show a left organization's notifications via listNotifications", async () => {
    const { results: items, unreadCount } = await inbox(leaver);
    expect(items).toEqual([]);
    expect(unreadCount).toBe(0);
    expect(JSON.stringify(items)).not.toContain('Renamed');
  });

  it('lists a current member their notifications with names (positive control)', async () => {
    const { results: items, unreadCount } = await inbox(stayer);
    expect(unreadCount).toBe(2);
    const fresh = items.find((item) => item.subjectId === attachmentIds.fresh);
    expect(fresh).toMatchObject({
      subjectName: 'Fresh item',
      channel: { name: 'Renamed organization', thumbnailUrl: 'https://example.com/organization.png' },
      organization: { name: 'Renamed organization', entityType: 'organization' },
    });
  });

  it("must not mail a left organization's mention via the instant email, even on a row anyone may read", async () => {
    // A public row reads for any account, so only the organization's membership keeps the leaver out.
    onTestFinished(overrideConfig(publicReadGrants, { attachment: true }));
    await adminDb.update(attachmentsTable).set({ public: true }).where(eq(attachmentsTable.id, attachmentIds.mentioning));
    onTestFinished(
      async () => void (await adminDb.update(attachmentsTable).set({ public: false }).where(eq(attachmentsTable.id, attachmentIds.mentioning))),
    );

    await fanOutMention();
    expect(mailsTo(leaver.email)).toEqual([]);
    const leaverRows = await db.select().from(notificationsTable).where(eq(notificationsTable.userId, leaver.id));
    expect(leaverRows.map((row) => row.subjectId)).toEqual([attachmentIds.secret]);
    // A current member's mention goes out (positive control).
    expect(mailsTo(stayer.email).map(({ recipient }) => 'subjectName' in recipient && recipient.subjectName)).toEqual(['Mentioning item']);
  });

  it("must not mail a left organization's items, nor reach past the first window, via the digest", async () => {
    await runDigest(noon());

    expect(mailsTo(leaver.email)).toEqual([]);

    // The stayer's first digest covers the fresh mention only, not the month-old one.
    const [digest] = mailsTo(stayer.email);
    const sectionsHtml = digest && 'sectionsHtml' in digest.recipient ? String(digest.recipient.sectionsHtml) : '';
    expect(sectionsHtml).toContain('Fresh item');
    expect(sectionsHtml).not.toContain('Old item');
  });

  // Attack: the operator suspends the tenant. Its inbox rows keep its organization's name and thumbnail, and its digest
  // names its items and channels: none of that may reach a member while the tenant serves no one.
  it("must not list, count or mail a suspended tenant's notifications", async () => {
    expect((await inbox(stayer)).unreadCount).toBe(2);
    const setStatus = async (status: 'active' | 'suspended') => {
      await db.update(tenantsTable).set({ status }).where(eq(tenantsTable.id, tenant.tenantId));
      invalidateCache.tenant(tenant.tenantId);
    };
    await setStatus('suspended');
    onTestFinished(() => setStatus('active'));

    const { results: items, unreadCount } = await inbox(stayer);
    expect(items).toEqual([]);
    expect(unreadCount).toBe(0);
    await runDigest(noon());
    expect(mailsTo(stayer.email)).toEqual([]);
  });

  describe('with a member role that reads only its own attachments', () => {
    // An app configuration the engine supports: `read: 'own'` hides the admin's items from the stayer, who stays in
    // the organization, as leaving a channel below it does in an app that has them.
    assumeMemberAttachmentPolicy({ read: 'own' });

    it('must not name an item the member may no longer read via the inbox, the mention mail or the digest', async () => {
      // The stayer still belongs, so the rows stay, but none names its item or channel.
      const { results: items, unreadCount } = await inbox(stayer);
      expect(unreadCount).toBe(2);
      for (const item of items) expect(item).toMatchObject({ subjectName: '', channel: null });

      await fanOutMention();
      expect(mailsTo(stayer.email)).toEqual([]);

      await runDigest(noon());
      expect(mailsTo(stayer.email)).toEqual([]);
    });
  });
});
