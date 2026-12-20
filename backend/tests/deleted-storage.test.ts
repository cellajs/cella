// review:unreviewed

import { eq, inArray } from 'drizzle-orm';
import { appConfig, type YjsDocRef } from 'shared';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteStoredObjects, deleteStoredPrefix } from '#/lib/object-storage';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { deletedStorageTable } from '#/modules/entities/deleted-storage-db';
import { clearDeletedStorage } from '#/modules/entities/operations/clear-deleted-storage';
import { runRetention } from '#/modules/entities/operations/run-retention';
import { organizationsTable } from '#/modules/organization/organization-db';
import { yjsDocumentsTable } from '#/modules/yjs/yjs-db';
import { getIsoDate } from '#/utils/iso-date';
import { maintenanceDb as db } from './helpers';
import { cleanupEntityHierarchy, insertAttachmentIn, seedAttachmentHome } from './hierarchy-helpers';
import { clearSecurityTestData, createTestTenant } from './security/helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const deletedKeys = () => vi.mocked(deleteStoredObjects).mock.calls.flatMap(([, keys]) => keys);
const deletedPrefixes = () => vi.mocked(deleteStoredPrefix).mock.calls.map(([bucket, prefix]) => `${bucket}:${prefix}`);

/**
 * The job deletes a removed row's files for good, however the row left.
 * It takes only keys that row alone named under its organization's prefix.
 */
describe('Deleted storage', async () => {
  const call = await createAppClient();
  const plans: TestEntityHierarchyPlan[] = [];

  const seed = async (label: string) => {
    const tenant = await createTestTenant(call, label);
    const plan = await seedAttachmentHome({ id: tenant.organization.id, tenantId: tenant.tenantId }, tenant.user.id);
    plans.push(plan);
    const keyOf = (name: string) => `${tenant.organization.id}/${tenant.user.id}/${name}`;
    const insert = (keys: Record<string, string>, fields: { createdAt?: string; deletedAt?: string; seq?: number; bucketName?: string } = {}) => {
      const id = generateId();
      return insertAttachmentIn(plan, {
        id,
        tenantId: tenant.tenantId,
        bucketName: appConfig.s3.privateBucketName,
        keys,
        createdBy: tenant.user.id,
        deletedBy: fields.deletedAt ? tenant.user.id : null,
        ...fields,
      }).then(() => id);
    };
    return { tenant, keyOf, insert };
  };

  // A run takes the oldest batch only: rows queued by other files in this worker would crowd out this file's.
  beforeEach(async () => {
    await db.delete(deletedStorageTable);
    vi.mocked(deleteStoredObjects).mockClear();
    vi.mocked(deleteStoredPrefix).mockClear();
  });

  afterAll(async () => {
    await cleanupEntityHierarchy(db, ...plans);
    await clearSecurityTestData();
  });

  it("deletes a purged or dropped row's files and documents, never a key an existing row or a seed names", async () => {
    const { tenant, keyOf, insert } = await seed('deleted-storage');
    const expiredAt = new Date(Date.now() - (appConfig.retention.deletedDays + 1) * 86_400_000).toISOString();
    // A fresh row: retention collects an old row no host names when attachments are an owned embedding.
    await insert({ original: keyOf('shared.pdf') }, { createdAt: getIsoDate() });
    await insert({ original: keyOf('gone.pdf'), preview: keyOf('shared.pdf') }, { deletedAt: expiredAt, seq: 5 });
    await insert({ original: 'seed/v1/notes/original.txt' }, { deletedAt: expiredAt, seq: 6 });
    const dropped = await insert({ original: keyOf('dropped.pdf') });
    const scope: YjsDocRef = { entityType: 'attachment', entityId: dropped, tenantId: tenant.tenantId, organizationId: tenant.organization.id };
    await db.insert(yjsDocumentsTable).values({ ...scope, state: Buffer.from(new Uint8Array()) });

    await runRetention();
    await db.delete(attachmentsTable).where(eq(attachmentsTable.id, dropped));
    await clearDeletedStorage();

    expect(deletedKeys()).toEqual(expect.arrayContaining([keyOf('gone.pdf'), keyOf('dropped.pdf')]));
    expect(deletedKeys()).not.toContain(keyOf('shared.pdf'));
    expect(deletedKeys()).not.toContain('seed/v1/notes/original.txt');
    expect(await db.select().from(yjsDocumentsTable).where(eq(yjsDocumentsTable.entityId, dropped))).toHaveLength(0);
  });

  it("deletes the file a replace gave up and keeps the row's new file and its document", async () => {
    const { tenant, keyOf, insert } = await seed('replaced-storage');
    const replaced = await insert({ original: keyOf('picture.png'), thumbnail: keyOf('picture-thumbnail.webp') });
    const scope: YjsDocRef = { entityType: 'attachment', entityId: replaced, tenantId: tenant.tenantId, organizationId: tenant.organization.id };
    await db.insert(yjsDocumentsTable).values({ ...scope, state: Buffer.from(new Uint8Array()) });

    await db
      .update(attachmentsTable)
      .set({ keys: { original: keyOf('cropped.png') }, fileReplacedAt: getIsoDate() })
      .where(eq(attachmentsTable.id, replaced));
    await clearDeletedStorage();

    expect(deletedKeys().sort()).toEqual([keyOf('picture-thumbnail.webp'), keyOf('picture.png')]);
    expect(await db.select().from(yjsDocumentsTable).where(eq(yjsDocumentsTable.entityId, replaced))).toHaveLength(1);
    await db.delete(yjsDocumentsTable).where(eq(yjsDocumentsTable.entityId, replaced));
  });

  it("deletes the files of an organization's cascade and everything under its prefix", async () => {
    const { tenant, keyOf, insert } = await seed('deleted-organization');
    const attachment = await insert({ original: keyOf('cascaded.pdf') });

    await db.delete(organizationsTable).where(eq(organizationsTable.id, tenant.organization.id));
    await clearDeletedStorage();

    expect(
      await db
        .select()
        .from(attachmentsTable)
        .where(inArray(attachmentsTable.id, [attachment])),
    ).toHaveLength(0);
    expect(deletedKeys()).toContain(keyOf('cascaded.pdf'));
    for (const bucket of [appConfig.s3.privateBucketName, appConfig.s3.publicBucketName]) {
      expect(deletedPrefixes()).toContain(`${bucket}:${tenant.organization.id}/`);
    }
  });

  it("deletes a deleted row's files, never one its organization's image still names", async () => {
    const { tenant, keyOf, insert } = await seed('deleted-named-image');
    const banner = keyOf('banner.webp');
    const bannerUrl = `${appConfig.s3.publicCDNUrl}/${banner}`;
    await db.update(organizationsTable).set({ bannerUrl }).where(eq(organizationsTable.id, tenant.organization.id));
    // The attachment stands in for any row of the organization that names its banner.
    const attachment = await insert({ original: banner, thumbnail: keyOf('thumbnail.webp') }, { bucketName: appConfig.s3.publicBucketName });

    await db.delete(attachmentsTable).where(eq(attachmentsTable.id, attachment));
    await clearDeletedStorage();

    expect(deletedKeys()).toContain(keyOf('thumbnail.webp'));
    expect(deletedKeys()).not.toContain(banner);
  });
});
