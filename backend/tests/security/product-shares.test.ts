// review:unreviewed

import { eq } from 'drizzle-orm';
import { shareAttachment, unshareAttachment } from 'sdk';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders, memberRole } from '../fixtures';
import { expectRefusal, maintenanceDb } from '../helpers';
import { insertAttachmentIn, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

/** A share opens a row to anyone with its link: only a row's updater starts one, and only in a tenant that shares. */
describe('Product shares', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own' });
  const call = await createAppClient();
  let live: TestTenant;
  let demo: TestTenant;
  let member: { id: string; sessionCookie: string };
  let uploader: { id: string; sessionCookie: string };
  const othersRowId = generateId();
  const demoRowId = generateId();

  const request = (tenant: TestTenant, attachmentId: string, sessionCookie: string) => ({
    path: { tenantId: tenant.tenantId, organizationId: tenant.organization.id, attachmentId },
    body: {},
    headers: { ...defaultHeaders, Cookie: sessionCookie },
  });
  const shareOf = async (id: string) => {
    const [row] = await maintenanceDb
      .select({ shared: attachmentsTable.shared, sharedBy: attachmentsTable.sharedBy, linkCode: attachmentsTable.linkCode })
      .from(attachmentsTable)
      .where(eq(attachmentsTable.id, id));
    if (!row) throw new Error(`No attachment ${id}`);
    return row;
  };

  beforeAll(async () => {
    live = await createTestTenant(call, 'shares-live');
    const org = { id: live.organization.id, tenantId: live.tenantId };
    member = await createOrgUser(call, live.tenantId, live.organization.id, 'shares-member', memberRole);
    uploader = await createOrgUser(call, live.tenantId, live.organization.id, 'shares-uploader', memberRole);
    const home = await seedAttachmentHome(org, live.user.id);
    await joinAttachmentHome(org, home, member.id);
    await joinAttachmentHome(org, home, uploader.id);
    await insertAttachmentIn(home, { id: othersRowId, tenantId: live.tenantId, createdBy: uploader.id, publishedAt: getIsoDate() });

    demo = await createTestTenant(call, 'shares-demo', 'demo');
    const demoOrg = { id: demo.organization.id, tenantId: demo.tenantId };
    const demoHome = await seedAttachmentHome(demoOrg, demo.user.id);
    await insertAttachmentIn(demoHome, { id: demoRowId, tenantId: demo.tenantId, createdBy: demo.user.id, publishedAt: getIsoDate() });
  });

  afterAll(async () => await clearSecurityTestData());

  it('must not let a member who may not update the row share it', async () => {
    await expectRefusal(await call(shareAttachment, request(live, othersRowId, member.sessionCookie)), 403, 'forbidden');
    expect(await shareOf(othersRowId)).toMatchObject({ shared: false, sharedBy: null });
  });

  it('must not share a row in a tenant whose kind shares nothing', async () => {
    await expectRefusal(await call(shareAttachment, request(demo, demoRowId, demo.sessionCookie)), 403, 'restrict_by_tenant_kind');
    expect(await shareOf(demoRowId)).toMatchObject({ shared: false, sharedBy: null });
  });

  it('must not let a member who neither may update the row, shared it nor administers the organization end its share', async () => {
    const shared = await call(shareAttachment, request(live, othersRowId, uploader.sessionCookie));
    expect(shared.response.status).toBe(200);
    const { linkCode } = await shareOf(othersRowId);
    const { link, attachment } = dataOf(shared);
    expect(link).toContain(linkCode);
    // The response row names no sharer.
    expect(attachment).toMatchObject({ id: othersRowId, shared: true, linkCode });
    expect(attachment).not.toHaveProperty('sharedBy');

    await expectRefusal(await call(unshareAttachment, request(live, othersRowId, member.sessionCookie)), 403, 'forbidden');
    expect(await shareOf(othersRowId)).toEqual({ shared: true, sharedBy: uploader.id, linkCode });

    // The organization admin may end the share.
    const ended = await call(unshareAttachment, request(live, othersRowId, live.sessionCookie));
    expect(ended.response.status).toBe(200);
    expect(ended.data).toMatchObject({ id: othersRowId, shared: false, shareEndsAt: null });
    // The row keeps its link, which now opens to its readers alone.
    expect(await shareOf(othersRowId)).toEqual({ shared: false, sharedBy: null, linkCode });
  });
});
