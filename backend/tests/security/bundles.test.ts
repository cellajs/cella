// review status:unreviewed

import crypto from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  batchDeleteBundles,
  type CreateBundleData,
  createBundle,
  downloadBundle,
  getBundle,
  getOrganization,
  joinOrganization,
  type ListBundlesResponse,
  listBundles,
  listOrganizations,
  type Organization,
  refreshBundle,
  type StartBundleVolumeData,
  type StartBundleVolumeResponse,
  startBundleVolume,
} from 'sdk';
import { appConfig, buildPolicyIndex, type PolicyIndex, policyMatrix } from 'shared';
import { bundleLimits } from 'shared/bundle/limits';
import { transloaditService } from 'shared/transloadit-config';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { expiryBatchSql } from '#/db/retention-batches';
import { expiryRules } from '#/db/retention-rules';
import { env } from '#/env';
import type { ActivityRow, ProductActivityEvent } from '#/lib/activity-bus';
import { guardedFetch } from '#/lib/guarded-fetch';
import { deleteStoredObjects } from '#/lib/object-storage';
import { buildInsertableProduct } from '#/mocks';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { liveBundlesPerCreator } from '#/modules/bundle/operations/create-bundle';
import { deletedStorageTable } from '#/modules/entities/deleted-storage-db';
import { notificationsTable } from '#/modules/notification/notification-db';
import { fanOutNotifications } from '#/modules/notification/operations/fan-out';
import { adminRole, assemblyCreatedAnswer, defaultHeaders, memberRole, overrideConfig, transloaditTestKeys } from '../fixtures';
import { adminDb, createSystemAdminUser, createTestOrganization, createTestSession, expectRefusal } from '../helpers';
import { insertAttachmentIn, joinAttachmentHome, seedAttachmentHome } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createOrgUser } from './helpers';

const secret = transloaditTestKeys.TRANSLOADIT_SECRET;
const hour = 60 * 60 * 1000;
const day = 24 * hour;

type EntityActionPermissions = NonNullable<ReturnType<PolicyIndex['get']>>;

/** Sets the bundle policy these tests assume: the suite runs on an app whose matrix grants bundles otherwise. */
function assumeBundlePolicy() {
  const assumed: [string, EntityActionPermissions][] = [
    [adminRole, { create: 1, read: 'own', update: 0, delete: 'own' }],
    [memberRole, { create: 0, read: 0, update: 0, delete: 0 }],
  ];
  let saved: [EntityActionPermissions, EntityActionPermissions][] = [];
  beforeEach(() => {
    saved = assumed.map(([role, cells]) => {
      const permissions = buildPolicyIndex(policyMatrix, 'bundle').get(`organization:${role}`);
      if (!permissions) throw new Error(`The bundle policy has no organization row for ${role}`);
      const before = { ...permissions };
      Object.assign(permissions, cells);
      return [permissions, before];
    });
  });
  afterEach(() => {
    for (const [permissions, before] of saved) Object.assign(permissions, before);
  });
}

describe('Bundles', async () => {
  assumeBundlePolicy();
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');

  let organization: { id: string; tenantId: string };
  let elsewhere: { id: string; tenantId: string };
  let creator: { id: string; sessionCookie: string };
  let otherAdmin: { id: string; sessionCookie: string };
  let member: { id: string; sessionCookie: string };
  let home: Awaited<ReturnType<typeof seedAttachmentHome>>;
  const readableId = generateId();
  const draftId = generateId();
  const foreignId = generateId();
  const hugeId = generateId();
  const seedFileId = generateId();
  let restoreEnv: () => void;

  const path = () => ({ tenantId: organization.tenantId, organizationId: organization.id });
  const as = (user: { sessionCookie: string }) => ({ ...defaultHeaders, Cookie: user.sessionCookie });
  const rowOf = async (id: string) => (await adminDb.select().from(bundlesTable).where(eq(bundlesTable.id, id)))[0];
  const keyOf = (id: string, volume = 1) => `${organization.id}/${creator.id}/bundles/${id}/volume-${volume}.zip`;

  const create = async (user = creator, volumeCount = 1, channel?: CreateBundleData['body']['channel']) => {
    const id = generateId();
    const body = {
      id,
      name: 'Acme export',
      channel: channel ?? { entityType: 'organization' as const, id: organization.id },
      volumeCount,
      fileCount: 1,
      totalBytes: 1000,
      stx: { mutationId: id, sourceId: 'test', fieldTimestamps: {} },
    };
    return { id, ...(await call(createBundle, { path: path(), body, headers: as(user) })) };
  };

  const answerCreate = (assemblyId = `asm-${generateId()}`) => {
    vi.mocked(fetch).mockResolvedValueOnce(assemblyCreatedAnswer(assemblyId));
    return assemblyId;
  };

  const sentAssemblies = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url, init]) => String(url).startsWith(`${transloaditService}/assemblies`) && init?.method === 'POST')
      .map(([, init]) => {
        const form = init?.body;
        if (!(form instanceof FormData)) throw new Error('An Assembly create sends a form');
        const params = String(form.get('params'));
        const notifyUrl = new URL(JSON.parse(params).notify_url);
        return { params, expected: form.get('num_expected_upload_files'), token: notifyUrl.searchParams.get('token') ?? '' };
      });

  const cancelled = () => vi.mocked(guardedFetch).mock.calls.flatMap(([url, init]) => (init?.method === 'DELETE' ? [url] : []));

  const start = (bundleId: string, body: StartBundleVolumeData['body'], user = creator) =>
    call(startBundleVolume, { path: { ...path(), bundleId }, body, headers: as(user) });

  const fileOf = (attachmentId: string, filePath = `files/${attachmentId}.pdf`) => ({ attachmentId, path: filePath });

  /** A stored file's row in the creator's organization. */
  const stored = (id: string, createdBy: string, columns: Record<string, unknown> = {}) => ({
    id,
    tenantId: organization.tenantId,
    createdBy,
    bucketName: appConfig.s3.privateBucketName,
    publicBucket: false,
    keys: { original: `${organization.id}/${createdBy}/${id}.pdf` },
    size: 1000,
    ...columns,
  });

  /** Creates a bundle and starts each volume with one file; `volume` is the first volume's Assembly and token. */
  const started = async (volumeCount = 1) => {
    const { id } = await create(creator, volumeCount);
    const assemblies: { assemblyId: string; token: string }[] = [];
    for (let volume = 1; volume <= volumeCount; volume++) {
      const assemblyId = answerCreate();
      const { response } = await start(id, { volume, files: [fileOf(readableId, `v${volume}/a.pdf`)], textCount: 1, textBytes: 10 });
      expect(response.status).toBe(200);
      assemblies.push({ assemblyId, token: sentAssemblies().at(-1)?.token ?? '' });
    }
    const [volume] = assemblies;
    if (!volume) throw new Error('A bundle starts one volume at least');
    return { id, assemblies, volume };
  };

  const notify = (bundleId: string, volume: number, token: string, status: Record<string, unknown>, signWith = secret) => {
    const transloadit = JSON.stringify(status);
    const signature = crypto.createHmac('sha1', signWith).update(transloadit).digest('hex');
    const query = new URLSearchParams({ bundleId, volume: String(volume), token });
    return baseApp.request(`/tenants/${organization.tenantId}/organizations/${organization.id}/bundles:notify?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ transloadit, signature }).toString(),
    });
  };
  const statusAnswer = (text: string) => ({
    url: 'https://api2.transloadit.com/assemblies/x',
    status: 200,
    headers: new Headers(),
    body: Buffer.from(text),
    text,
  });
  const completed = (assemblyId: string, ignored: string[] = []) => ({
    ok: 'ASSEMBLY_COMPLETED',
    assembly_id: assemblyId,
    ignored_errors: ignored.map((step) => ({ step, error: 'HTTP_IMPORT_NOT_FOUND' })),
    ignored_error_count: ignored.length,
  });

  beforeAll(async () => {
    restoreEnv = overrideConfig(env, transloaditTestKeys);
    organization = await createTestOrganization();
    creator = await createOrgUser(call, organization.tenantId, organization.id, 'bundle-creator', adminRole);
    otherAdmin = await createOrgUser(call, organization.tenantId, organization.id, 'bundle-other-admin', adminRole);
    member = await createOrgUser(call, organization.tenantId, organization.id, 'bundle-member', memberRole);
    home = await seedAttachmentHome(organization, creator.id);
    await joinAttachmentHome(organization, home, creator.id);
    await joinAttachmentHome(organization, home, member.id);

    await insertAttachmentIn(home, stored(readableId, creator.id));
    await insertAttachmentIn(home, stored(hugeId, creator.id, { size: bundleLimits.bytesPerVolume }));
    // A shared seed file: its row reads like any other, but no signed link reaches its key
    await insertAttachmentIn(
      home,
      stored(seedFileId, creator.id, { bucketName: appConfig.s3.publicBucketName, keys: { original: 'seed/v1/readme/original.pdf' } }),
    );
    // A file in a document its uploader has not published: nobody else reads it.
    await insertAttachmentIn(home, stored(draftId, member.id, { publishedAt: null }));

    elsewhere = await createTestOrganization();
    const elsewhereHome = await seedAttachmentHome(elsewhere, creator.id);
    await insertAttachmentIn(elsewhereHome, {
      id: foreignId,
      tenantId: elsewhere.tenantId,
      createdBy: creator.id,
      bucketName: appConfig.s3.privateBucketName,
      keys: { original: `${elsewhere.id}/${creator.id}/${foreignId}.pdf` },
    });
  });

  // No test reaches Transloadit: these are the default answers, which a test may override.
  beforeEach(() => {
    vi.mocked(guardedFetch).mockImplementation(async (_url, init) =>
      statusAnswer(init?.method === 'DELETE' ? '{"ok":"ASSEMBLY_CANCELED"}' : '{"ok":"ASSEMBLY_UPLOADING"}'),
    );
  });

  // The creator's cap counts live bundles: each test starts with none.
  afterEach(async () => {
    await adminDb
      .update(bundlesTable)
      .set({ deletedAt: new Date().toISOString(), deletedBy: creator.id })
      .where(and(eq(bundlesTable.createdBy, creator.id), isNull(bundlesTable.deletedAt)));
  });

  afterAll(async () => {
    restoreEnv();
    await clearSecurityTestData();
  });

  it('must not start a volume that names a file the caller may not read, of another organization or none at all', async () => {
    const { id } = await create();
    for (const attachmentId of [draftId, foreignId, generateId()]) {
      const answer = await start(id, { volume: 1, files: [fileOf(readableId), fileOf(attachmentId)], textCount: 0, textBytes: 0 });
      await expectRefusal(answer, 404, 'not_found', attachmentId);
      expect(JSON.stringify(answer.error)).not.toContain(attachmentId);
    }
    expect(sentAssemblies()).toEqual([]);
    expect((await rowOf(id))?.volumes[0]?.status).toBe('pending');
  });

  it('must not start a volume that names a file the caller may not read, though another of its files is only unsignable', async () => {
    const { id } = await create();
    const answer = await start(id, {
      volume: 1,
      files: [fileOf(seedFileId, 'a/seed.pdf'), fileOf(draftId, 'a/draft.pdf')],
      textCount: 1,
      textBytes: 1,
    });
    await expectRefusal(answer, 404, 'not_found');
    expect(sentAssemblies()).toEqual([]);
  });

  it('must not start a volume that names a bound file, though the caller reads it and its host', async () => {
    const { id } = await create();
    // No product is bound in cella itself: the file is bound here to a host its creator reads, the bundle.
    onTestFinished(
      overrideConfig(appConfig, { productBindings: [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'groupId' }] }),
    );
    const boundId = generateId();
    await insertAttachmentIn(home, stored(boundId, creator.id, { groupId: id }));

    const answer = await start(id, { volume: 1, files: [fileOf(readableId), fileOf(boundId)], textCount: 0, textBytes: 0 });
    await expectRefusal(answer, 404, 'not_found');
    expect(sentAssemblies()).toEqual([]);
    expect((await rowOf(id))?.volumes[0]?.status).toBe('pending');
  });

  it('leaves out a file the caller reads but no signed link reaches, and counts it toward the files missing', async () => {
    const { id } = await create();
    const assemblyId = answerCreate();
    const files = [fileOf(readableId, 'a/kept.pdf'), fileOf(seedFileId, 'a/seed.pdf')];
    const answer = await start(id, { volume: 1, files, textCount: 1, textBytes: 10 });
    expect(answer.response.status).toBe(200);
    const [sent] = sentAssemblies();
    expect(sent?.params).toContain('a/kept.pdf');
    expect(sent?.params).not.toContain('a/seed.pdf');
    expect((answer.data as StartBundleVolumeResponse).bundle.volumes[0]).toMatchObject({ fileCount: 2, filesMissing: 1 });

    // A file the packer cannot fetch adds one to the `filesMissing` the start counted
    expect((await notify(id, 1, sent?.token ?? '', completed(assemblyId, ['f0001']))).status).toBe(204);
    expect(await rowOf(id)).toMatchObject({ status: 'ready', fileCount: 2, filesMissing: 2 });
  });

  it('must not start a volume left with no file and no text once its unsignable files are out', async () => {
    const { id } = await create();
    await expectRefusal(await start(id, { volume: 1, files: [fileOf(seedFileId)], textCount: 0, textBytes: 0 }), 400, 'invalid_request');
    expect(sentAssemblies()).toEqual([]);
  });

  it('answers a start Transloadit refuses as the packer being unavailable, not the API, and gives the volume back', async () => {
    const { id } = await create();
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ error: 'INTERNAL_ERROR' }), { status: 500 }));
    const answer = await start(id, { volume: 1, files: [fileOf(readableId)], textCount: 1, textBytes: 10 });
    await expectRefusal(answer, 503, 'bundle_unavailable');
    expect(answer.error).toMatchObject({ reason: 'packer_refused' });
    expect((await rowOf(id))?.volumes[0]).toMatchObject({ status: 'pending', startedAt: null });
  });

  it('must not start a volume with a path that leaves the zip, repeats another, takes a written file or names a template variable', async () => {
    const { id } = await create();
    const refusedPaths = [
      ['../escape.pdf'],
      ['files/./a.pdf'],
      ['files/a.pdf', 'Files/A.pdf'],
      ['manifest.json'],
      ['readme.md'],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a Transloadit variable in a path is one of the attacks
      ['files/${assembly.id}.pdf'],
    ];
    for (const paths of refusedPaths) {
      // A file of its own per path: a path taken twice is refused as a path, not as one file named twice
      const files = paths.map((filePath, index) => fileOf(index ? hugeId : readableId, filePath));
      await expectRefusal(await start(id, { volume: 1, files, textCount: 0, textBytes: 0 }), 400, 'invalid_request', paths.join(', '));
    }
    expect(sentAssemblies()).toEqual([]);
  });

  it('must not start a volume that names one file twice, which would pack its bytes twice', async () => {
    const { id } = await create();
    const files = [fileOf(readableId, 'a/one.pdf'), fileOf(readableId, 'b/two.pdf')];
    await expectRefusal(await start(id, { volume: 1, files, textCount: 0, textBytes: 0 }), 400, 'invalid_request');
    expect(sentAssemblies()).toEqual([]);
  });

  it('must not start a volume past a cap, with its bytes counted from the file rows and not the request', async () => {
    const { id } = await create(creator, 2);
    const pastCaps: StartBundleVolumeData['body'][] = [
      { volume: 1, files: [], textCount: bundleLimits.textEntriesPerVolume + 1, textBytes: 0 },
      { volume: 1, files: [], textCount: 1, textBytes: bundleLimits.textBytesPerVolume + 1 },
      { volume: bundleLimits.volumesPerBundle + 1, files: [fileOf(readableId)], textCount: 0, textBytes: 0 },
      {
        volume: 1,
        files: Array.from({ length: bundleLimits.filesPerVolume + 1 }, (_, index) => fileOf(generateId(), `files/${index}.pdf`)),
        textCount: 0,
        textBytes: 0,
      },
    ];
    for (const body of pastCaps) expect((await start(id, body)).response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    await expectRefusal(await start(id, { volume: 1, files: [fileOf(hugeId)], textCount: 1, textBytes: 1 }), 400, 'invalid_request', 'bytes');
    await expectRefusal(await start(id, { volume: 3, files: [fileOf(readableId)], textCount: 0, textBytes: 0 }), 400, 'invalid_request', 'volume');
    expect(sentAssemblies()).toEqual([]);
  });

  it('answers a start with its upload target and the bundle it moved on, and a repeat with the same target', async () => {
    const { id } = await create();
    const assemblyId = answerCreate();
    const body = { volume: 1, files: [fileOf(readableId, 'Group A/essay.pdf')], textCount: 2, textBytes: 300 };
    const first = await start(id, body);
    const again = await start(id, body);

    const answer = first.data as StartBundleVolumeResponse;
    expect(answer.assemblyUrl).toContain(assemblyId);
    expect(answer.bundle).toMatchObject({ id, status: 'building', keys: { '1': keyOf(id) } });
    expect(answer.bundle.volumes[0]).toMatchObject({ status: 'uploading', fileCount: 1, textCount: 2, bytes: 1300, failure: null });
    expect(answer.bundle.volumes[0]?.startedAt).toEqual(expect.any(String));
    expect(again.data).toMatchObject({ tusUrl: answer.tusUrl, assemblyUrl: answer.assemblyUrl });
    expect(sentAssemblies()).toHaveLength(1);
    // The start writes fields only the server writes: the stored `stx` stays the create's.
    expect((await rowOf(id))?.stx).toMatchObject({ sourceId: 'test' });
  });

  it('refuses a start while another start of the volume holds it', async () => {
    const { id } = await create();
    const row = await rowOf(id);
    const volumes = (row?.volumes ?? []).map((volume) => ({ ...volume, status: 'starting' as const, startedAt: new Date().toISOString() }));
    await adminDb.update(bundlesTable).set({ status: 'building', volumes }).where(eq(bundlesTable.id, id));

    await expectRefusal(await start(id, { volume: 1, files: [fileOf(readableId)], textCount: 0, textBytes: 0 }), 409, 'bundle_status');
    expect(sentAssemblies()).toEqual([]);
  });

  it('cancels an Assembly it cannot record, and keeps the key its zip lands under for the deletion', async () => {
    const { id } = await create();
    const assemblyId = answerCreate();
    await adminDb.execute(
      sql.raw(`CREATE OR REPLACE FUNCTION bundle_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$;
        CREATE TRIGGER bundle_test_refuse BEFORE UPDATE ON bundles FOR EACH ROW
        WHEN (NEW.id = '${id}' AND NEW.volumes->0->>'status' = 'uploading') EXECUTE FUNCTION bundle_test_refuse();`),
    );
    try {
      const answer = await start(id, { volume: 1, files: [fileOf(readableId)], textCount: 0, textBytes: 0 });
      expect(answer.response.status).toBeGreaterThanOrEqual(500);
    } finally {
      await adminDb.execute(sql.raw('DROP TRIGGER IF EXISTS bundle_test_refuse ON bundles; DROP FUNCTION IF EXISTS bundle_test_refuse();'));
    }
    expect(cancelled()).toEqual([`https://api2.transloadit.com/assemblies/${assemblyId}`]);
    expect((await rowOf(id))?.keys).toEqual({ '1': keyOf(id) });
  });

  it('must not settle a volume by a callback with a forged signature, a wrong token, or the Assembly of another bundle', async () => {
    const x = await started();
    const y = await started();

    await expectRefusal(await notify(x.id, 1, x.volume.token, completed(x.volume.assemblyId), 'guessed-secret'), 401, 'unauthorized', 'forged');
    await expectRefusal(await notify(x.id, 1, y.volume.token, completed(x.volume.assemblyId)), 401, 'unauthorized', 'wrong token');
    await expectRefusal(await notify(y.id, 1, x.volume.token, completed(x.volume.assemblyId)), 401, 'unauthorized', "x's post at y");
    await expectRefusal(await notify(y.id, 1, y.volume.token, completed(x.volume.assemblyId)), 401, 'unauthorized', "x's Assembly for y");
    expect((await rowOf(x.id))?.volumes[0]?.status).toBe('uploading');
    expect((await rowOf(y.id))?.volumes[0]?.status).toBe('uploading');

    // Positive control: the volume's own callback settles it.
    expect((await notify(x.id, 1, x.volume.token, completed(x.volume.assemblyId))).status).toBe(204);
    expect((await rowOf(x.id))?.volumes[0]?.status).toBe('stored');
  });

  it('settles a volume once, and is ready only when every volume is stored, with the stored sizes and no writer', async () => {
    const { id, assemblies } = await started(2);
    const [first, second] = assemblies;
    if (!first || !second) throw new Error('Both volumes started');

    expect((await notify(id, 1, first.token, completed(first.assemblyId, ['f0001']))).status).toBe(204);
    const afterFirst = await rowOf(id);
    expect(afterFirst).toMatchObject({ status: 'building', expiresAt: null });
    expect(afterFirst?.volumes[0]).toMatchObject({ status: 'stored', filesMissing: 1, bytes: 1 });

    expect((await notify(id, 1, first.token, { ok: 'REQUEST_ABORTED', assembly_id: first.assemblyId })).status).toBe(204);
    expect((await rowOf(id))?.updatedAt).toBe(afterFirst?.updatedAt);

    expect((await notify(id, 2, second.token, completed(second.assemblyId))).status).toBe(204);
    const ready = await rowOf(id);
    expect(ready).toMatchObject({ status: 'ready', updatedBy: null, fileCount: 2, filesMissing: 1, totalBytes: 2 });
    const days = (Date.parse(ready?.expiresAt ?? '') - Date.parse(ready?.updatedAt ?? '')) / day;
    expect(days).toBe(appConfig.retention.bundleDaysAfterReady);
  });

  it('answers a callback for a deleted bundle as done, and changes nothing', async () => {
    const { id, volume } = await started();
    expect((await call(batchDeleteBundles, { path: path(), body: { ids: [id] }, headers: as(creator) })).response.status).toBe(200);
    const deleted = await rowOf(id);

    expect((await notify(id, 1, volume.token, completed(volume.assemblyId))).status).toBe(204);
    expect(await rowOf(id)).toEqual(deleted);
  });

  it('tells the creator a bundle settled, though its settle names no writer', async () => {
    const { id, volume } = await started();
    await notify(id, 1, volume.token, completed(volume.assemblyId));

    const row: ActivityRow = {
      activityId: `act:${generateId()}`,
      actorId: null,
      changedFields: null,
      stx: null,
      rowData: { id, organizationId: organization.id },
    };
    // Test mock: the CDC worker fills the remaining fields of an event; the fan-out reads only these.
    const event = {
      type: 'bundle.updated',
      action: 'update',
      entityType: 'bundle',
      tenantId: organization.tenantId,
      organizationId: organization.id,
      rowData: null,
      rows: [row],
    } as unknown as ProductActivityEvent;
    await fanOutNotifications(event);

    const told = await adminDb
      .select({ userId: notificationsTable.userId, kind: notificationsTable.kind })
      .from(notificationsTable)
      .where(eq(notificationsTable.subjectId, id));
    expect(told).toEqual([{ userId: creator.id, kind: 'bundle.ready' }]);
  });

  it('must not sign a download of a bundle that is not ready, and signs a short one once it is', async () => {
    const { id, volume } = await started();
    const download = () => call(downloadBundle, { path: { ...path(), bundleId: id }, body: { volume: 1 }, headers: as(creator) });

    await expectRefusal(await download(), 409, 'bundle_status');
    await notify(id, 1, volume.token, completed(volume.assemblyId));
    const { data, response } = await download();
    expect(response.status).toBe(200);
    const url = new URL((data as { url: string }).url);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('response-content-disposition')).toContain('attachment');

    // Past its end, before the nightly expiry tombstones it.
    await adminDb
      .update(bundlesTable)
      .set({ expiresAt: new Date(Date.now() - hour).toISOString() })
      .where(eq(bundlesTable.id, id));
    await expectRefusal(await download(), 409, 'bundle_status');
  });

  it('fails a volume still packing an hour after it started, and cancels its Assembly', async () => {
    const { id, volume } = await started();
    const volumes = (await rowOf(id))?.volumes.map((entry) => ({ ...entry, startedAt: new Date(Date.now() - 2 * hour).toISOString() }));
    await adminDb.update(bundlesTable).set({ volumes }).where(eq(bundlesTable.id, id));

    const { data } = await call(refreshBundle, { path: { ...path(), bundleId: id }, headers: as(creator) });
    expect(data).toMatchObject({ status: 'failed', volumes: [{ status: 'failed', failure: 'timeout' }] });
    expect(cancelled()).toEqual([`https://api2.transloadit.com/assemblies/${volume.assemblyId}`]);
  });

  it('fails the volumes that never started of a building bundle nothing changed for an hour', async () => {
    const { id } = await create(creator, 2);
    answerCreate();
    expect((await start(id, { volume: 1, files: [fileOf(readableId)], textCount: 1, textBytes: 1 })).response.status).toBe(200);
    await adminDb
      .update(bundlesTable)
      .set({ updatedAt: new Date(Date.now() - 2 * hour).toISOString() })
      .where(eq(bundlesTable.id, id));

    const { data } = await call(refreshBundle, { path: { ...path(), bundleId: id }, headers: as(creator) });
    expect(data).toMatchObject({ status: 'failed', volumes: [{ status: 'uploading' }, { status: 'failed', failure: 'timeout' }] });
  });

  it("must not let another admin read, list, refresh, download, start or delete the creator's bundle", async () => {
    const { id } = await started();
    const bundlePath = { ...path(), bundleId: id };
    const listed = async (user: { sessionCookie: string }) =>
      ((await call(listBundles, { path: path(), headers: as(user) })).data as ListBundlesResponse).results.map((row) => row.id);

    await expectRefusal(await call(getBundle, { path: bundlePath, headers: as(otherAdmin) }), 404, 'not_found');
    await expectRefusal(await call(refreshBundle, { path: bundlePath, headers: as(otherAdmin) }), 404, 'not_found');
    await expectRefusal(await call(downloadBundle, { path: bundlePath, body: { volume: 1 }, headers: as(otherAdmin) }), 404, 'not_found');
    await expectRefusal(await start(id, { volume: 1, files: [], textCount: 1, textBytes: 1 }, otherAdmin), 404, 'not_found');
    await expectRefusal(await call(batchDeleteBundles, { path: path(), body: { ids: [id] }, headers: as(otherAdmin) }), 403, 'forbidden');
    expect(await listed(otherAdmin)).not.toContain(id);
    expect((await rowOf(id))?.deletedAt).toBeNull();

    // Positive control: its creator reads, lists and deletes it, and its zip goes with it.
    expect((await call(getBundle, { path: bundlePath, headers: as(creator) })).response.status).toBe(200);
    expect(await listed(creator)).toContain(id);
    expect((await call(batchDeleteBundles, { path: path(), body: { ids: [id] }, headers: as(creator) })).response.status).toBe(200);
    expect(vi.mocked(deleteStoredObjects)).toHaveBeenCalledWith(appConfig.s3.privateBucketName, [keyOf(id)]);
  });

  it("must not let a system admin who joined read, list, refresh, download or start another person's bundle", async () => {
    const { id, volume } = await started();
    await notify(id, 1, volume.token, completed(volume.assemblyId));
    const bundlePath = { ...path(), bundleId: id };
    const sysAdminUser = await createSystemAdminUser('bundle-sysadmin@security-test.com');
    const sysAdmin = { id: sysAdminUser.id, sessionCookie: await createTestSession(sysAdminUser) };
    // The join makes the system admin an admin of the organization, who reads no one else's bundle either.
    expect((await call(joinOrganization, { body: { organizationId: organization.id }, headers: as(sysAdmin) })).response.status).toBe(200);

    await expectRefusal(await call(getBundle, { path: bundlePath, headers: as(sysAdmin) }), 404, 'not_found');
    await expectRefusal(await call(refreshBundle, { path: bundlePath, headers: as(sysAdmin) }), 404, 'not_found');
    await expectRefusal(await call(downloadBundle, { path: bundlePath, body: { volume: 1 }, headers: as(sysAdmin) }), 404, 'not_found');
    await expectRefusal(await start(id, { volume: 1, files: [fileOf(draftId)], textCount: 0, textBytes: 0 }, sysAdmin), 404, 'not_found');
    const { data } = await call(listBundles, { path: path(), headers: as(sysAdmin) });
    expect((data as ListBundlesResponse).results.map((row) => row.id)).not.toContain(id);

    // Positive control: its creator downloads it.
    expect((await call(downloadBundle, { path: bundlePath, body: { volume: 1 }, headers: as(creator) })).response.status).toBe(200);
  });

  it("must not give a member or another admin the organization's bundle totals and newest stamps", async () => {
    await create();
    const counts = async (user: { sessionCookie: string }) => {
      const query = { include: 'counts' };
      const read = (await call(getOrganization, { path: path(), query, headers: as(user) })).data as Organization;
      const list = (await call(listOrganizations, { query, headers: as(user) })).data as { results: Organization[] };
      return [read.included.counts, list.results.find((row) => row.id === organization.id)?.included.counts];
    };

    for (const user of [member, otherAdmin]) {
      for (const seen of await counts(user)) {
        expect(seen).toBeDefined();
        expect(seen?.entities).not.toHaveProperty('bundle');
        expect(seen?.entitiesSelf).not.toHaveProperty('bundle');
        expect(seen?.activity).not.toHaveProperty('bundle');
      }
    }

    // Positive control: once the member's role reads every bundle, both answers count them.
    Object.assign(buildPolicyIndex(policyMatrix, 'bundle').get(`organization:${memberRole}`) ?? {}, { read: 1 });
    for (const seen of await counts(member)) expect(seen?.entities).toHaveProperty('bundle');
  });

  it('must not let a member create a bundle', async () => {
    await expectRefusal(await create(member), 403, 'forbidden');
  });

  it('must not create a bundle whose channel is another organization or a channel outside this one', async () => {
    await expectRefusal(await create(creator, 1, { entityType: 'organization', id: elsewhere.id }), 404, 'not_found');
    const plan = await seedAttachmentHome(elsewhere, creator.id);
    for (const { channelType, id } of plan.seedChannelRows) {
      await expectRefusal(await create(creator, 1, { entityType: channelType, id }), 404, 'not_found', channelType);
    }
  });

  it('must not let one person hold more live bundles than their cap', async () => {
    const capped = await createOrgUser(call, organization.tenantId, organization.id, 'bundle-capped', adminRole);
    for (let index = 0; index < liveBundlesPerCreator; index++) expect((await create(capped)).response.status).toBe(201);
    await expectRefusal(await create(capped), 403, 'bundle_limit_reached');
    // Another person of the tenant still creates one.
    expect((await create(otherAdmin)).response.status).toBe(201);
  });

  it('expires a bundle as a tombstone that queues its zips, and keeps one whose last change is recent', async () => {
    const now = Date.now();
    const at = (msAgo: number) => new Date(now - msAgo).toISOString();
    const bundle = (columns: Record<string, unknown>) => {
      const id = generateId();
      const row = buildInsertableProduct(
        'bundle',
        {
          id,
          tenantId: organization.tenantId,
          organizationId: organization.id,
          createdBy: creator.id,
          updatedBy: null,
          deletedBy: null,
          keys: { '1': keyOf(id) },
          ...columns,
        },
        id,
      );
      return row;
    };
    const rows = {
      readyLongAgo: bundle({ status: 'ready', createdAt: at(9 * day), expiresAt: at(day) }),
      readyRecently: bundle({ status: 'ready', createdAt: at(2 * day), expiresAt: at(-day) }),
      idleBuilding: bundle({ status: 'building', createdAt: at(3 * day), updatedAt: at((appConfig.retention.unfinishedDays + 1) * day) }),
      busyBuilding: bundle({ status: 'building', createdAt: at(2 * day), updatedAt: at(60_000) }),
      deletedRecently: bundle({ status: 'ready', createdAt: at(9 * day), expiresAt: at(day), deletedAt: at(60_000), deletedBy: creator.id }),
    };
    const ids = Object.fromEntries(Object.entries(rows).map(([name, row]) => [name, String(row.id)]));
    // buildInsertableProduct returns a config-derived Record, so the insert type needs a cast.
    await adminDb.insert(bundlesTable).values(Object.values(rows) as (typeof bundlesTable.$inferInsert)[]);

    // Runs one expiry batch per rule: a whole `runRetention()` would age out this suite's files too.
    for (const rule of expiryRules) await adminDb.execute(sql.raw(expiryBatchSql(rule)));

    const stored = await adminDb
      .select()
      .from(bundlesTable)
      .where(inArray(bundlesTable.id, Object.values(ids)));
    const deletedAtOf = (name: string) => stored.find((row) => row.id === ids[name])?.deletedAt;
    expect(stored).toHaveLength(Object.keys(rows).length);
    expect(deletedAtOf('readyLongAgo')).toEqual(expect.any(String));
    expect(deletedAtOf('idleBuilding')).toEqual(expect.any(String));
    expect(deletedAtOf('readyRecently')).toBeNull();
    expect(deletedAtOf('busyBuilding')).toBeNull();
    expect(stored.find((row) => row.id === ids.readyLongAgo)?.stx).toMatchObject({ sourceId: 'retention' });

    const queued = await adminDb
      .select({ entityId: deletedStorageTable.entityId, storage: deletedStorageTable.storage })
      .from(deletedStorageTable)
      .where(inArray(deletedStorageTable.entityId, Object.values(ids)));
    expect(queued.map(({ entityId }) => entityId).sort()).toEqual([ids.readyLongAgo, ids.idleBuilding].sort());
    for (const { entityId, storage } of queued)
      expect(storage).toEqual({ bucket_name: appConfig.s3.privateBucketName, keys: { '1': keyOf(entityId) } });
  });

  it('must not answer the Assembly details of a bundle in any response', async () => {
    const created = await create();
    const assemblyId = answerCreate();
    const target = await start(created.id, { volume: 1, files: [fileOf(readableId)], textCount: 1, textBytes: 1 });
    const bundlePath = { ...path(), bundleId: created.id };
    const answers = [
      created.data,
      target.data,
      (await call(getBundle, { path: bundlePath, headers: as(creator) })).data,
      (await call(listBundles, { path: path(), headers: as(creator) })).data,
      (await call(refreshBundle, { path: bundlePath, headers: as(creator) })).data,
    ];
    const { token } = sentAssemblies().at(-1) ?? { token: '' };
    for (const answer of answers) {
      const text = JSON.stringify(answer);
      expect(text).not.toContain('"assemblies"');
      expect(text).not.toContain('tokenHash');
      expect(text).not.toContain(token);
      expect(text).not.toContain('X-Amz-Signature');
    }
    // The upload target names the Assembly on purpose: the browser's uploads join it.
    expect(JSON.stringify(target.data)).toContain(assemblyId);
  });
});
