// review:unreviewed

import { eq } from 'drizzle-orm';
import { batchCreateAttachments, getUploadToken, linkAttachmentKeys, presignAttachmentUrls, replaceAttachmentFile } from 'sdk';
import { appConfig } from 'shared';
import { linkContentType } from 'shared/file-kind';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteStoredObjects } from '#/lib/object-storage';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { adminRole, defaultHeaders, overrideConfig } from '../fixtures';
import { expectRefusal, maintenanceDb } from '../helpers';
import { attachmentBody, insertAttachmentIn, seedAttachmentHome } from '../hierarchy-helpers';
import { bearerHeaders, serviceAccountWithKey } from '../oauth-helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createFactorOrgUser, createOrgUser, createTestTenant, type TestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });
// An upload token needs uploads on, and an app's config may turn them off.
overrideConfig(appConfig.has, { uploads: true });

/** The storage key an upload for `tenant`'s user lands on: the upload token's `<organizationId>/<userId>` prefix. */
const keyOf = (tenant: TestTenant, name: string) => `${tenant.organization.id}/${tenant.user.id}/${name}`;

/** A user must not plant another tenant's or member's storage key on their own attachment row and presign it. */
describe('Attachment storage keys', async () => {
  const call = await createAppClient();
  let victim: TestTenant;
  let attacker: TestTenant;
  let attackerPlan: TestEntityHierarchyPlan;

  /** `claims` are storage fields the client may send but the server decides. */
  const bodyFor = (id: string, keys: { original: string; preview?: string }, claims: { bucketName?: string; publicBucket?: boolean } = {}) =>
    attachmentBody(id, attackerPlan, { keys, ...claims });

  const create = (body: Record<string, unknown>, headers: Record<string, string> = { ...defaultHeaders, Cookie: attacker.sessionCookie }) =>
    call(batchCreateAttachments, {
      path: { tenantId: attacker.tenantId, organizationId: attacker.organization.id },
      body: [body] as never,
      headers,
    });

  const presign = (attachmentId: string) =>
    call(presignAttachmentUrls, {
      path: { tenantId: attacker.tenantId, organizationId: attacker.organization.id },
      body: { items: [{ attachmentId, variant: 'original' }] },
      headers: { ...defaultHeaders, Cookie: attacker.sessionCookie },
    });

  const rowExists = async (id: string) =>
    (await maintenanceDb.select({ id: attachmentsTable.id }).from(attachmentsTable).where(eq(attachmentsTable.id, id))).length > 0;

  const storageOf = async (id: string) =>
    (
      await maintenanceDb
        .select({ publicBucket: attachmentsTable.publicBucket, bucketName: attachmentsTable.bucketName })
        .from(attachmentsTable)
        .where(eq(attachmentsTable.id, id))
    )[0];

  const privateStorage = { publicBucket: false, bucketName: appConfig.s3.privateBucketName };

  beforeAll(async () => {
    victim = await createTestTenant(call, 'storage-victim');
    attacker = await createTestTenant(call, 'storage-attacker');
    attackerPlan = await seedAttachmentHome({ id: attacker.organization.id, tenantId: attacker.tenantId }, attacker.user.id);
  });

  afterAll(async () => await clearSecurityTestData());

  it("must not plant another tenant's storage key via batchCreateAttachments", async () => {
    const id = generateId();
    const { error, response } = await create(bodyFor(id, { original: keyOf(victim, 'contract.pdf') }));
    await expectRefusal({ response, error }, 400, 'invalid_request');
    expect(await rowExists(id)).toBe(false);
  });

  it("must not register another member's upload via batchCreateAttachments", async () => {
    const coMember = await createOrgUser(call, attacker.tenantId, attacker.organization.id, 'storage-key-owner');
    const id = generateId();
    const { error, response } = await create(bodyFor(id, { original: `${attacker.organization.id}/${coMember.id}/payroll.pdf` }));
    await expectRefusal({ response, error }, 400, 'invalid_request');
    expect(await rowExists(id)).toBe(false);
  });

  it('must not reach outside the prefix via dot segments or a variant key', async () => {
    const traversal = generateId();
    const dots = await create(bodyFor(traversal, { original: `${attacker.organization.id}/../${keyOf(victim, 'x.pdf')}` }));
    expect(dots.response.status).toBe(400);

    const variant = generateId();
    const body = bodyFor(variant, { original: keyOf(attacker, 'own.pdf') });
    const planted = await create({ ...body, keys: { ...body.keys, preview: keyOf(victim, 'preview.png') } });
    expect(planted.response.status).toBe(400);
    expect(await rowExists(traversal)).toBe(false);
    expect(await rowExists(variant)).toBe(false);
  });

  it('must not reach outside the prefix behind a blob: prefix via batchCreateAttachments', async () => {
    const vectors = [
      `blob:x/../${keyOf(victim, 'contract.pdf')}`,
      `blob:${attacker.organization.id}/../${keyOf(victim, 'contract.pdf')}`,
      `blob:http://localhost:3000/../../${keyOf(victim, 'contract.pdf')}`,
    ];
    for (const original of vectors) {
      const id = generateId();
      const { error, response } = await create(bodyFor(id, { original }));
      await expectRefusal({ response, error }, 400, 'invalid_request', original);
      expect(await rowExists(id), original).toBe(false);
    }
  });

  /** Reinserts the row with `original` as its key, as an unchecked insert would: no update changes a stored key. */
  const plantKeys = async (id: string, original: string) => {
    const [row] = await maintenanceDb.delete(attachmentsTable).where(eq(attachmentsTable.id, id)).returning();
    return maintenanceDb
      .insert(attachmentsTable)
      .values({ ...row, keys: { original } })
      .returning({ id: attachmentsTable.id });
  };

  it('must not sign a blob: key via presignAttachmentUrls', async () => {
    for (const planted of [`blob:/../${keyOf(victim, 'contract.pdf')}`, 'blob:http://localhost:3000/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c']) {
      const id = generateId();
      expect((await create(bodyFor(id, { original: keyOf(attacker, 'own.pdf') }))).response.status).toBe(201);
      await plantKeys(id, planted);

      const signed = await presign(id);
      expect(signed.response.status).toBe(200);
      const result = dataOf(signed);
      expect(result.results, planted).toEqual([]);
      expect(result.refusedIds, planted).toEqual([id]);
    }
  });

  it('stores an offline upload under its local blob URL (positive control)', async () => {
    const id = generateId();
    const original = 'blob:http://localhost:3000/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';
    expect((await create(bodyFor(id, { original }))).response.status).toBe(201);
    expect(await rowExists(id)).toBe(true);
  });

  it('must not name a bucket outside the app via batchCreateAttachments', async () => {
    const id = generateId();
    const claims = { bucketName: 'another-apps-bucket' };
    const { response } = await create(bodyFor(id, { original: keyOf(attacker, 'own.pdf') }, claims));
    // The server decides the bucket and ignores the claim.
    expect(response.status).toBe(201);
    expect(await storageOf(id)).toEqual(privateStorage);
  });

  it('must not store an attachment as public via claiming the public bucket', async () => {
    const id = generateId();
    const claims = { publicBucket: true, bucketName: appConfig.s3.publicBucketName };
    const { response } = await create(bodyFor(id, { original: keyOf(attacker, 'own.pdf') }, claims));
    expect(response.status).toBe(201);
    expect(await storageOf(id)).toEqual(privateStorage);
  });

  it('must not sign a planted key already stored on a row via presignAttachmentUrls', async () => {
    const id = generateId();
    expect((await create(bodyFor(id, { original: keyOf(attacker, 'own.pdf') }))).response.status).toBe(201);
    // A row written before keys were checked: presign refuses the planted key without the create check.
    expect(await plantKeys(id, keyOf(victim, 'contract.pdf'))).toHaveLength(1);

    const signed = await presign(id);
    expect(signed.response.status).toBe(200);
    const result = dataOf(signed);
    expect(result.results).toEqual([]);
    expect(result.refusedIds).toEqual([id]);
  });

  it('stores an attachment private and signs its key under the organization prefix (positive control)', async () => {
    const id = generateId();
    const key = keyOf(attacker, 'own.pdf');
    expect((await create(bodyFor(id, { original: key }))).response.status).toBe(201);
    expect(await storageOf(id)).toEqual(privateStorage);

    const signed = await presign(id);
    expect(signed.response.status).toBe(200);
    const result = dataOf(signed);
    expect(result.refusedIds).toEqual([]);
    expect(result.results[0]?.url).toContain(key);
  });

  // Every reader of a link row loads its card's picture: one from another site would learn who read the row.
  it("must not store a link that loads another site's picture or player, opens a script, names storage or passes as a file", async () => {
    const linkCard = {
      url: 'https://example.com/post',
      description: '',
      publisher: 'example.com',
      type: 'link',
      image: null,
      icon: null,
      width: 0,
      height: 0,
      fetchedAt: new Date().toISOString(),
      playerUrl: null,
    };
    const link = { contentType: linkContentType, size: 0, keys: {}, filename: 'example.com', linkCard };
    const refused = [
      { ...link, linkCard: { ...linkCard, image: 'https://evil.example/pixel.png' } },
      { ...link, linkCard: { ...linkCard, url: 'javascript:alert(1)' } },
      { ...link, linkCard: { ...linkCard, playerUrl: 'https://login.evil.example/embed' } },
      { ...link, keys: { original: keyOf(attacker, 'file.pdf') } },
      { ...link, contentType: 'application/pdf' },
      // A file under the link content type would skip the stored-size check.
      { contentType: linkContentType },
    ];
    for (const fields of refused) {
      const id = generateId();
      const { response } = await create(attachmentBody(id, attackerPlan, fields));
      expect(response.status, JSON.stringify(fields)).toBe(400);
      expect(await rowExists(id)).toBe(false);
    }

    const id = generateId();
    const created = await create(attachmentBody(id, attackerPlan, { ...link, size: 5_000_000 }));
    expect(dataOf(created).results[0]).toMatchObject({ id, keys: {}, size: 0, linkCard: { url: linkCard.url, image: null } });
  });

  it('must not issue an upload token into another organization via organizationId', async () => {
    const foreign = await call(getUploadToken, {
      query: { templateId: 'attachment', organizationId: victim.organization.id },
      headers: { ...defaultHeaders, Cookie: attacker.sessionCookie },
    });
    expect(foreign.response.status).toBe(404);

    const own = await call(getUploadToken, {
      query: { templateId: 'attachment', organizationId: attacker.organization.id },
      headers: { ...defaultHeaders, Cookie: attacker.sessionCookie },
    });
    expect(own.response.status).toBe(200);
    expect(dataOf(own).sub).toBe(`${attacker.organization.id}/${attacker.user.id}`);
  });

  it("must not register a member's upload via an API key", async () => {
    const admin = await createFactorOrgUser(call, attacker.tenantId, attacker.organization.id, 'storage-key-admin', adminRole);
    const { clientSecret } = await serviceAccountWithKey({ id: attacker.organization.id, tenantId: attacker.tenantId }, admin.sessionCookie);

    // The token needs a session, so nothing is ever stored under the service account's own prefix.
    const token = await call(getUploadToken, {
      query: { templateId: 'attachment', organizationId: attacker.organization.id },
      headers: bearerHeaders(clientSecret),
    });
    expect(token.response.status).toBe(401);

    const id = generateId();
    await expectRefusal(await create(bodyFor(id, { original: keyOf(attacker, 'member.pdf') }), bearerHeaders(clientSecret)), 400, 'invalid_request');
    expect(await rowExists(id)).toBe(false);
  });

  describe('linking the keys of a deferred upload', () => {
    const localKey = 'blob:http://localhost:3000/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';

    const link = (id: string, keys: { original: string; preview?: string }, cookie = attacker.sessionCookie) =>
      call(linkAttachmentKeys, {
        path: { tenantId: attacker.tenantId, organizationId: attacker.organization.id, attachmentId: id },
        body: { keys },
        headers: { ...defaultHeaders, Cookie: cookie },
      });

    const keysOf = async (id: string) =>
      (await maintenanceDb.select({ keys: attachmentsTable.keys }).from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0]?.keys;

    const createLocal = async () => {
      const id = generateId();
      expect((await create(bodyFor(id, { original: localKey }))).response.status).toBe(201);
      return id;
    };

    it("links the uploader's keys once; the same keys again are a no-op (positive control)", async () => {
      const id = await createLocal();
      const keys = { original: keyOf(attacker, 'late.png'), preview: keyOf(attacker, 'late-preview.png') };

      expect((await link(id, keys)).response.status).toBe(200);
      expect(await keysOf(id)).toEqual(keys);
      expect((await link(id, keys)).response.status).toBe(200);

      const { response, error } = await link(id, { original: keyOf(attacker, 'other.png') });
      await expectRefusal({ response, error }, 409, 'invalid_request');
      expect(await keysOf(id)).toEqual(keys);
    });

    it('must not let anyone but the uploader link keys, an organization admin included', async () => {
      const id = await createLocal();
      const coAdmin = await createOrgUser(call, attacker.tenantId, attacker.organization.id, 'storage-co-admin', adminRole);
      const keys = { original: `${attacker.organization.id}/${coAdmin.id}/theirs.png` };

      const { response, error } = await link(id, keys, coAdmin.sessionCookie);
      await expectRefusal({ response, error }, 403, 'forbidden');
      expect(await keysOf(id)).toEqual({ original: localKey });
    });

    it("must not link a key outside the uploader's own prefix, or a local key", async () => {
      const id = await createLocal();
      const coMember = await createOrgUser(call, attacker.tenantId, attacker.organization.id, 'storage-co-member');
      const refused = [
        keyOf(victim, 'contract.pdf'),
        `${attacker.organization.id}/${coMember.id}/theirs.png`,
        `${attacker.organization.id}/${attacker.user.id}/../${coMember.id}/theirs.png`,
        localKey,
        '',
      ];
      for (const original of refused) {
        const { response, error } = await link(id, { original });
        await expectRefusal({ response, error }, 400, 'invalid_request', original);
      }
      expect(await keysOf(id)).toEqual({ original: localKey });
    });

    it('must not link keys to a deleted attachment', async () => {
      const id = await createLocal();
      await maintenanceDb.update(attachmentsTable).set({ deletedAt: new Date().toISOString() }).where(eq(attachmentsTable.id, id));

      const { response, error } = await link(id, { original: keyOf(attacker, 'late.png') });
      await expectRefusal({ response, error }, 404, 'not_found');
    });
  });

  /** A replace signs the caller's new keys and deletes the row's old ones: neither may reach a file the caller does not hold. */
  describe('replacing a stored file', () => {
    const replace = (id: string, original: string, replacesKey: string, tenant = attacker) =>
      call(replaceAttachmentFile, {
        path: { tenantId: tenant.tenantId, organizationId: tenant.organization.id, attachmentId: id },
        body: { keys: { original }, replacesKey, filename: 'cropped.png', contentType: 'image/png', size: 2048, convertedContentType: null },
        headers: { ...defaultHeaders, Cookie: attacker.sessionCookie },
      });

    const fileOf = async (id: string) =>
      (
        await maintenanceDb
          .select({ keys: attachmentsTable.keys, fileReplacedAt: attachmentsTable.fileReplacedAt, fileReplacedBy: attachmentsTable.fileReplacedBy })
          .from(attachmentsTable)
          .where(eq(attachmentsTable.id, id))
      )[0];

    const createStored = async (name: string) => {
      const id = generateId();
      const original = keyOf(attacker, name);
      expect((await create(bodyFor(id, { original }))).response.status).toBe(201);
      return { id, original };
    };

    const deletedKeys = () => vi.mocked(deleteStoredObjects).mock.calls.flatMap(([, keys]) => keys);

    beforeEach(() => vi.mocked(deleteStoredObjects).mockClear());

    it('stores the new file once, names who replaced it and deletes the old file (positive control)', async () => {
      const { id, original } = await createStored('picture.png');
      const cropped = keyOf(attacker, 'cropped.png');

      const replaced = dataOf(await replace(id, cropped, original));
      expect(replaced).toMatchObject({ keys: { original: cropped }, filename: 'cropped.png', fileReplacedBy: { id: attacker.user.id } });
      expect(replaced.fileReplacedAt).not.toBeNull();
      expect(deletedKeys()).toEqual([original]);

      // A retry after a lost response, then a second edit made on the file that is gone.
      expect((await replace(id, cropped, original)).response.status).toBe(200);
      await expectRefusal(await replace(id, keyOf(attacker, 'other.png'), original), 409, 'invalid_request');
      expect(await fileOf(id)).toMatchObject({ keys: { original: cropped }, fileReplacedAt: replaced.fileReplacedAt });
    });

    it("must not store a key outside the caller's own prefix, or a local key", async () => {
      const { id, original } = await createStored('kept.png');
      const coMember = await createOrgUser(call, attacker.tenantId, attacker.organization.id, 'replace-co-member');
      const refused = [
        keyOf(victim, 'contract.pdf'),
        `${attacker.organization.id}/${coMember.id}/theirs.png`,
        `${attacker.organization.id}/${attacker.user.id}/../${coMember.id}/theirs.png`,
        'blob:http://localhost:3000/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c',
        '',
      ];
      for (const planted of refused) await expectRefusal(await replace(id, planted, original), 400, 'invalid_request', planted);
      expect(await fileOf(id)).toEqual({ keys: { original }, fileReplacedAt: null, fileReplacedBy: null });
      expect(deletedKeys()).toEqual([]);
    });

    it('must not delete a file another attachment still names', async () => {
      const { id, original } = await createStored('twice.png');
      expect((await create(bodyFor(generateId(), { original }))).response.status).toBe(201);

      expect((await replace(id, keyOf(attacker, 'twice-cropped.png'), original)).response.status).toBe(200);
      expect(deletedKeys()).toEqual([]);
    });

    it("must not replace another tenant's file, on either tenant's path", async () => {
      const victimPlan = await seedAttachmentHome({ id: victim.organization.id, tenantId: victim.tenantId }, victim.user.id);
      const id = generateId();
      const original = keyOf(victim, 'theirs.png');
      await insertAttachmentIn(victimPlan, {
        id,
        tenantId: victim.tenantId,
        bucketName: appConfig.s3.privateBucketName,
        keys: { original },
        createdBy: victim.user.id,
      });

      await expectRefusal(await replace(id, keyOf(attacker, 'mine.png'), original, victim), 403, 'forbidden');
      await expectRefusal(await replace(id, keyOf(attacker, 'mine.png'), original), 404, 'not_found');
      expect(await fileOf(id)).toEqual({ keys: { original }, fileReplacedAt: null, fileReplacedBy: null });
      expect(deletedKeys()).toEqual([]);
    });

    it('must not replace a link, a file that is not stored yet or a file in the public bucket', async () => {
      const local = generateId();
      const localKey = `blob:http://localhost:3000/${local}`;
      expect((await create(bodyFor(local, { original: localKey }))).response.status).toBe(201);

      const published = await createStored('published.png');
      await maintenanceDb.update(attachmentsTable).set({ publicBucket: true }).where(eq(attachmentsTable.id, published.id));

      const link = generateId();
      expect((await create(bodyFor(link, { original: localKey }))).response.status).toBe(201);
      const [row] = await maintenanceDb.delete(attachmentsTable).where(eq(attachmentsTable.id, link)).returning();
      await maintenanceDb.insert(attachmentsTable).values({ ...row, keys: {}, contentType: linkContentType, size: 0 });

      for (const [id, replacesKey] of [
        [local, localKey],
        [published.id, published.original],
        [link, ''],
      ]) {
        await expectRefusal(await replace(id, keyOf(attacker, 'new.png'), replacesKey), 409, 'invalid_request', id);
      }
      expect(deletedKeys()).toEqual([]);
    });
  });
});
