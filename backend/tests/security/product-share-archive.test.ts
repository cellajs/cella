import { eq } from 'drizzle-orm';
import { shareAttachment } from 'sdk';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { shareProductOp, unshareProductOp } from '#/modules/entities/operations/share-product';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders, memberRole } from '../fixtures';
import { adminDb } from '../helpers';
import { insertAttachmentIn, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';

// The template homes its shareable type in the organization, which no archive closes: this veto closes an organization
// the archived set holds, as the real one closes a channel below it.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  return {
    ...actual,
    archiveCloses: (...[action, subject, archivedIds, overrides]: Parameters<typeof actual.archiveCloses>) =>
      actual.archiveCloses(action, subject, archivedIds, overrides) ||
      (action !== 'read' && actual.hierarchy.isProduct(subject.entityType) && archivedIds.has(subject.channelIds.organization ?? '')),
  };
});

setTestConfig({ enabledAuthStrategies: ['passkey'] });

/** An archive closes a row's home to writes, a new share among them, and leaves a share there to end. */
describe('Product shares in an archived home', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own' });
  const call = await createAppClient();
  let live: TestTenant;
  let uploader: { id: string };
  let archivedHome: Set<string>;
  const sharedId = generateId();
  const unsharedId = generateId();

  const shareOf = async (id: string) => {
    const [row] = await adminDb
      .select({ shared: attachmentsTable.shared, shareCode: attachmentsTable.shareCode })
      .from(attachmentsTable)
      .where(eq(attachmentsTable.id, id));
    return row;
  };

  // A stand-in for the guards' context, with the fields the operations read, whose archived set holds the row's home.
  const archivedContext = async (userId: string) => {
    const bindings = await baseDb.select().from(membershipsTable).where(eq(membershipsTable.userId, userId));
    const [tenant] = await adminDb.select().from(tenantsTable).where(eq(tenantsTable.id, live.tenantId));
    return {
      var: {
        actor: { kind: 'user', id: userId, bindings, scopes: null },
        isSystemAdmin: false,
        db: baseDb,
        tenant,
        tenantId: live.tenantId,
        organizationId: live.organization.id,
        archivedChannelIds: archivedHome,
      },
    } as unknown as ActorContext;
  };

  beforeAll(async () => {
    live = await createTestTenant(call, 'share-archive');
    const org = { id: live.organization.id, tenantId: live.tenantId };
    uploader = await createOrgUser(call, live.tenantId, live.organization.id, 'share-archive-uploader', memberRole);
    const home = await seedAttachmentHome(org, live.user.id);
    await joinAttachmentHome(org, home, uploader.id);
    archivedHome = new Set([org.id, ...Object.values(home.channelIdColumns)]);
    for (const id of [sharedId, unsharedId]) {
      await insertAttachmentIn(home, { id, tenantId: live.tenantId, createdBy: uploader.id, publishedAt: getIsoDate() });
    }

    // The organization admin shares the uploader's row while its home is open.
    const shared = await call(shareAttachment, {
      path: { tenantId: live.tenantId, organizationId: live.organization.id, attachmentId: sharedId },
      body: {},
      headers: { ...defaultHeaders, Cookie: live.sessionCookie },
    });
    expect(shared.response.status).toBe(200);
  });

  afterAll(async () => await clearSecurityTestData());

  it('must not share a row whose home is archived', async () => {
    const ctx = await archivedContext(uploader.id);
    await expect(shareProductOp(ctx, 'attachment', unsharedId, {})).rejects.toMatchObject({ status: 403, type: 'channel_archived' });
    expect(await shareOf(unsharedId)).toEqual({ shared: false, shareCode: null });
  });

  it('ends a share in an archived home, for an updater who neither shared it nor administers the organization', async () => {
    await unshareProductOp(await archivedContext(uploader.id), 'attachment', sharedId, {});
    expect(await shareOf(sharedId)).toEqual({ shared: false, shareCode: null });
  });
});
