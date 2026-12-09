import { eq } from 'drizzle-orm';
import { type ShareAttachmentResponse, shareAttachment, unshareAttachment, updateAttachment } from 'sdk';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineBackendModule } from '#/lib/module';
import type { MutationRows } from '#/lib/mutation-bus';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders, memberRole } from '../fixtures';
import { adminDb, expectRefusal } from '../helpers';
import { insertAttachmentIn, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

/** A share opens a row to anyone with its link: only a row's updater starts one, and only in a tenant that shares. */
describe('Product shares', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own' });
  const call = await createAppClient();
  let live: TestTenant;
  let demo: TestTenant;
  let member: { id: string; sessionCookie: string };
  let uploader: { id: string; sessionCookie: string };
  const othersRowId = generateId();
  const ownRowId = generateId();
  const demoRowId = generateId();
  const handled: MutationRows<'attachment.updated'>[] = [];

  const request = (tenant: TestTenant, attachmentId: string, sessionCookie: string) => ({
    path: { tenantId: tenant.tenantId, organizationId: tenant.organization.id, attachmentId },
    body: {},
    headers: { ...defaultHeaders, Cookie: sessionCookie },
  });
  const shareOf = async (id: string) => {
    const [row] = await adminDb
      .select({ shared: attachmentsTable.shared, shareCode: attachmentsTable.shareCode })
      .from(attachmentsTable)
      .where(eq(attachmentsTable.id, id));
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
    await insertAttachmentIn(home, { id: ownRowId, tenantId: live.tenantId, createdBy: live.user.id, publishedAt: getIsoDate() });
    defineBackendModule({
      name: 'product-shares-probe',
      maintainer: 'app',
      packages: ['backend'],
      description: 'Records what a write of a shared row hands its handlers',
      onMutation: { 'attachment.updated': async (_ctx, payload) => void handled.push(payload) },
    });

    demo = await createTestTenant(call, 'shares-demo', 'demo');
    const demoOrg = { id: demo.organization.id, tenantId: demo.tenantId };
    const demoHome = await seedAttachmentHome(demoOrg, demo.user.id);
    await insertAttachmentIn(demoHome, { id: demoRowId, tenantId: demo.tenantId, createdBy: demo.user.id, publishedAt: getIsoDate() });
  });

  afterAll(async () => await clearSecurityTestData());

  it('must not let a member who may not update the row share it', async () => {
    await expectRefusal(await call(shareAttachment, request(live, othersRowId, member.sessionCookie)), 403, 'forbidden');
    expect(await shareOf(othersRowId)).toEqual({ shared: false, shareCode: null });
  });

  it('must not share a row in a tenant whose kind shares nothing', async () => {
    await expectRefusal(await call(shareAttachment, request(demo, demoRowId, demo.sessionCookie)), 403, 'restrict_by_tenant_kind');
    expect(await shareOf(demoRowId)).toEqual({ shared: false, shareCode: null });
  });

  it('must not let a member who neither may update the row, shared it nor administers the organization end its share', async () => {
    const shared = await call(shareAttachment, request(live, othersRowId, uploader.sessionCookie));
    expect(shared.response.status).toBe(200);
    const shareCode = (await shareOf(othersRowId))?.shareCode ?? '';
    const { link, attachment } = shared.data as ShareAttachmentResponse;
    expect(link).toContain(shareCode);
    // The response row holds neither the share code nor the sharer: the code travels in the link alone.
    expect(attachment).toMatchObject({ id: othersRowId, shared: true });
    expect(attachment).not.toHaveProperty('sharedBy');
    expect(JSON.stringify(attachment)).not.toContain(shareCode);

    await expectRefusal(await call(unshareAttachment, request(live, othersRowId, member.sessionCookie)), 403, 'forbidden');
    expect(await shareOf(othersRowId)).toEqual({ shared: true, shareCode });

    // The organization admin may end the share.
    const ended = await call(unshareAttachment, request(live, othersRowId, live.sessionCookie));
    expect(ended.response.status).toBe(200);
    expect(ended.data).toMatchObject({ id: othersRowId, shared: false, shareEndsAt: null });
    expect(await shareOf(othersRowId)).toEqual({ shared: false, shareCode: null });
  });

  it('must not hand the code to a handler of the share write or of a later update of the shared row', async () => {
    expect((await call(shareAttachment, request(live, ownRowId, live.sessionCookie))).response.status).toBe(200);
    const { shareCode } = (await shareOf(ownRowId)) ?? {};
    const renamed = await call(updateAttachment, {
      ...request(live, ownRowId, live.sessionCookie),
      body: { ops: { name: 'Renamed' }, stx: mockStxFor('name') },
    });
    expect(renamed.response.status).toBe(200);

    const writes = handled.filter(({ after }) => after?.some(({ id }) => id === ownRowId));
    expect(writes).toHaveLength(2);
    for (const { before = [], after = [] } of writes) {
      for (const row of [...before, ...after]) {
        expect(row).not.toHaveProperty('shareCode');
        expect(JSON.stringify(row)).not.toContain(shareCode);
      }
    }
  });
});
