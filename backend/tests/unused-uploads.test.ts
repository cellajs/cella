// review:unreviewed

import { eq } from 'drizzle-orm';
import { getUploadToken } from 'sdk';
import { appConfig } from 'shared';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteStoredObjects, listStoredPrefix } from '#/lib/object-storage';
import { getPgBoss } from '#/lib/pg-boss';
import { deleteUnusedUploads, unusedUploadsQueue } from '#/modules/entities/operations/delete-unused-uploads';
import { organizationsTable } from '#/modules/organization/organization-db';
import { usersTable } from '#/modules/user/user-db';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders } from './fixtures';
import { createSystemAdminUser, createTestSession, createTestUser, maintenanceDb as db } from './helpers';
import { cleanupEntityHierarchy, insertAttachmentIn, seedAttachmentHome } from './hierarchy-helpers';
import { clearSecurityTestData, createTestTenant } from './security/helpers';
import { createAppClient, dataOf } from './test-client';
import { setTestConfig } from './test-utils';

// A token is signed, and its check scheduled, only with keys; the setup's storage mock keeps every call local.
vi.mock('#/env', async (importOriginal) => {
  const { env, ...actual } = await importOriginal<typeof import('#/env')>();
  const keys = { TRANSLOADIT_KEY: 'key', TRANSLOADIT_SECRET: 'secret', S3_ACCESS_KEY_ID: 'id', S3_ACCESS_KEY_SECRET: 'secret' };
  return { ...actual, env: { ...env, ...keys } };
});

setTestConfig({ enabledAuthMethods: ['passkey'] });

const { privateBucketName, publicBucketName, publicCDNUrl } = appConfig.s3;
const { unusedDays } = appConfig.retention;
const daysAgo = (days: number) => Date.now() - days * 86_400_000;

/** The check of what was stored from 2 days before the unused period on. */
const since = new Date(daysAgo(unusedDays + 2)).toISOString();
const inWindow = daysAgo(unusedDays + 1);

describe('Unused uploads', async () => {
  const call = await createAppClient();
  const plans: TestEntityHierarchyPlan[] = [];

  const seed = async (label: string) => {
    const tenant = await createTestTenant(call, label);
    const plan = await seedAttachmentHome({ id: tenant.organization.id, tenantId: tenant.tenantId }, tenant.user.id);
    plans.push(plan);
    const sub = `${tenant.organization.id}/${tenant.user.id}`;
    return { ...tenant, plan, sub, keyOf: (name: string) => `${sub}/${name}` };
  };

  /** Fills the bucket: each key with the moment it was stored. */
  const store = (objects: Record<string, number>) =>
    vi.mocked(listStoredPrefix).mockImplementation(async function* (_bucket, prefix) {
      yield Object.entries(objects).flatMap(([key, storedAt]) => (key.startsWith(prefix) ? [{ key, storedAt }] : []));
    });
  const deletedKeys = () => vi.mocked(deleteStoredObjects).mock.calls.flatMap(([, keys]) => keys);

  beforeEach(() => {
    vi.mocked(deleteStoredObjects).mockClear();
  });

  afterAll(async () => {
    await cleanupEntityHierarchy(db, ...plans);
    await clearSecurityTestData();
  });

  it('deletes a stored file no row names, and never one a row, a tombstone or an export names', async () => {
    const { organization, tenantId, user, plan, sub, keyOf } = await seed('unused-uploads');
    const attachment = { tenantId, bucketName: privateBucketName, createdBy: user.id };
    await insertAttachmentIn(plan, { ...attachment, id: generateId(), keys: { original: keyOf('kept.pdf'), preview: `/${keyOf('slash.webp')}` } });
    await insertAttachmentIn(plan, {
      ...attachment,
      id: generateId(),
      keys: { original: keyOf('tombstone.pdf') },
      deletedAt: getIsoDate(),
      deletedBy: user.id,
    });
    store({
      [keyOf('kept.pdf')]: inWindow,
      [keyOf('slash.webp')]: inWindow,
      [keyOf('tombstone.pdf')]: inWindow,
      [keyOf('unused.pdf')]: inWindow,
      [`/${keyOf('unused-slash.pdf')}`]: inWindow,
      [keyOf('recent.pdf')]: daysAgo(unusedDays - 1),
      [keyOf('before-the-token.pdf')]: daysAgo(unusedDays + 5),
    });

    await deleteUnusedUploads({ bucketName: privateBucketName, sub, organizationId: organization.id, since });

    expect(deletedKeys().sort()).toEqual([`/${keyOf('unused-slash.pdf')}`, keyOf('unused.pdf')]);
  });

  it('never deletes an image a user or a channel shows, whoever uploaded it', async () => {
    const { organization } = await seed('unused-images');
    // A system admin's upload lies under their own prefix, also when another user or an organization shows it.
    const uploader = await createTestUser('unused-images-admin@example.com');
    const shown = await createTestUser('unused-images-shown@example.com');
    const keyOf = (name: string) => `${uploader.id}/${name}`;
    await db
      .update(usersTable)
      .set({ thumbnailUrl: `${publicCDNUrl}/${keyOf('thumbnail.webp')}` })
      .where(eq(usersTable.id, shown.id));
    await db
      .update(organizationsTable)
      .set({ bannerUrl: `${publicCDNUrl}//${keyOf('banner.webp')}` })
      .where(eq(organizationsTable.id, organization.id));
    store({ [keyOf('thumbnail.webp')]: inWindow, [keyOf('banner.webp')]: inWindow, [keyOf('unsaved.webp')]: inWindow });

    await deleteUnusedUploads({ bucketName: publicBucketName, sub: uploader.id, organizationId: null, since });

    expect(deletedKeys()).toEqual([keyOf('unsaved.webp')]);
  });

  it("schedules the check of an upload token's prefix past the unused period, and none for a system upload", async () => {
    const { organization, sessionCookie, sub } = await seed('unused-token');
    const send = vi.mocked((await getPgBoss('producer')).send);
    send.mockClear();

    const as = (cookie: string) => ({ headers: { ...defaultHeaders, Cookie: cookie } });
    const admin = await createSystemAdminUser('unused-token-admin@example.com');
    dataOf(await call(getUploadToken, { query: { templateId: 'newsletter' }, ...as(await createTestSession(admin)) }));
    expect(send).not.toHaveBeenCalled();
    dataOf(await call(getUploadToken, { query: { templateId: 'attachment', organizationId: organization.id }, ...as(sessionCookie) }));

    expect(send).toHaveBeenCalledExactlyOnceWith(
      unusedUploadsQueue.name,
      { bucketName: privateBucketName, sub, organizationId: organization.id, since: expect.any(String) },
      expect.objectContaining({ singletonKey: `${privateBucketName}/${sub}` }),
    );
    const [, , options] = send.mock.calls[0];
    expect(Date.parse(String(options?.startAfter))).toBeGreaterThan(Date.now() + unusedDays * 86_400_000);
  });
});
