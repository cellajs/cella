// review:unreviewed

import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { callHook, mutationsOf, resetMutationHooks } from '~/query/tests/mutation-hooks-kit';

const { batchDeleteAttachments } = vi.hoisted(() => ({
  batchDeleteAttachments: vi.fn(async (): Promise<{ rejectedIds: string[] }> => ({ rejectedIds: [] })),
}));

vi.mock('sdk', async (importOriginal) => ({ ...(await importOriginal<typeof import('sdk')>()), batchDeleteAttachments }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { info: vi.fn(), error: vi.fn() } }));
// Fixes the content-type filters the tier cases assert, independent of the app's config.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const localBlobStorage = { ...actual.appConfig.localBlobStorage, allowedContentTypes: [], excludedContentTypes: ['video/*'] };
  return { ...actual, appConfig: { ...actual.appConfig, localBlobStorage } };
});
vi.mock('~/modules/attachment/helpers/presign-batch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/attachment/helpers/presign-batch')>()),
  getPresignedUrlBatched: vi.fn(async (id: string, variant: string) => `https://storage.test/${id}/${variant}`),
}));
const { bindLocalUserDb } = await import('~/query/local-user-db');
const { attachmentsDb } = await import('~/modules/attachment/offline/attachments-db');
const { downloadService } = await import('~/modules/attachment/offline/download-service');
const { offlineFilesStore } = await import('~/modules/attachment/offline/offline-files-store');
const { attachmentStorage } = await import('~/modules/attachment/offline/storage-service');
const { attachmentQueryKeys, useAttachmentDeleteMutation } = await import('~/modules/attachment/query');
const { queryClient } = await import('~/query/query-client');
const { makeAttachment, makeQueueEntry } = await import('~/modules/attachment/tests/test-setup');
const { emitRowsRemoved } = await import('~/query/sync/sync-events');

const ctx = { organizationId: 'org-1' };

const storedKeys = (id: string) => ({ original: `org-1/u/${id}.png`, preview: `org-1/u/${id}-preview.png`, thumbnail: `org-1/u/${id}-thumb.png` });
const cachedRow = (id: string, overrides: Record<string, unknown> = {}) =>
  makeAttachment({ id, ...ctx, createdAt: '2026-11-01T00:00:00.000Z', keys: storedKeys(id), ...overrides });
/** Writes the organization's list the way sync or a key link does. */
const cacheRows = (...rows: ReturnType<typeof cachedRow>[]) =>
  queryClient.setQueryData(attachmentQueryKeys.list.home(ctx.organizationId), { results: rows, totalSize: rows.length });
const storedVariants = async (id: string) =>
  (await attachmentsDb.blobs.where('attachmentId').equals(id).toArray()).map((blob) => blob.variant).sort();
const statusOf = async (id: string) => (await attachmentsDb.downloadQueue.get(id))?.status;
/** A test holds the downloads back by swapping in a promise it settles itself. */
let downloadsMayRespond: Promise<void> = Promise.resolve();

describe('download service', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await downloadsMayRespond;
        return { ok: true, status: 200, blob: async () => new Blob(['bytes']) };
      }),
    );
    bindLocalUserDb('test-user');
    downloadService.start();
  });

  afterAll(() => {
    downloadService.stop();
    vi.unstubAllGlobals();
  });

  afterEach(async () => {
    queryClient.removeQueries({ queryKey: attachmentQueryKeys.list.base });
    await attachmentsDb.downloadQueue.clear();
    await attachmentsDb.blobs.clear();
    downloadsMayRespond = Promise.resolve();
    resetMutationHooks();
  });

  it("removes a deleted attachment's stored file and queue row from the device", async () => {
    await attachmentsDb.blobs.add({
      id: 'att-1:original',
      attachmentId: 'att-1',
      variant: 'original',
      organizationId: ctx.organizationId,
      blob: new Blob(['test']),
      size: 4,
      contentType: 'image/png',
      source: 'download',
      uploadStatus: 'uploaded',
      storedAt: new Date(),
      fileReplacedAt: null,
    });
    await attachmentsDb.downloadQueue.add(makeQueueEntry({ id: 'att-1', status: 'downloaded' }));

    callHook(() => useAttachmentDeleteMutation(ctx.organizationId)).mutate([makeAttachment({ id: 'att-1', ...ctx })]);
    await vi.waitFor(() => expect(mutationsOf('attachment', 'delete')[0]?.state.status).toBe('success'));

    await vi.waitFor(async () => {
      expect(await attachmentsDb.blobs.where('attachmentId').equals('att-1').count()).toBe(0);
      expect(await attachmentsDb.downloadQueue.get('att-1')).toBeUndefined();
    });
    expect(batchDeleteAttachments).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ ids: ['att-1'] }) }));
  });

  it("removes the stored file of an attachment a move took out of this reader's reach", async () => {
    await attachmentsDb.downloadQueue.add(makeQueueEntry({ id: 'att-2', status: 'downloaded' }));

    emitRowsRemoved({ productType: 'attachment', organizationId: ctx.organizationId, channelId: null, ids: ['att-2'], softDeleted: false });

    await vi.waitFor(async () => expect(await attachmentsDb.downloadQueue.get('att-2')).toBeUndefined());
  });

  // A row queued with its local key finishes with nothing stored, and a finished row never revives once linked.
  it("queues an offline upload once its keys link, and caches that file's previews", async () => {
    offlineFilesStore.setState({ tier: 'previews' });
    const upload = cachedRow('att-upload', { keys: { original: 'blob:http://localhost:3000/0f8c1a52-7e3b-4c9d-9a1e-2b6f4d8c0e17' } });

    cacheRows(upload);
    await downloadService.queueForDownload([upload]);
    expect(await attachmentsDb.downloadQueue.get('att-upload')).toBeUndefined();

    cacheRows({ ...upload, keys: storedKeys('att-upload') });
    await vi.waitFor(async () => expect(await statusOf('att-upload')).toBe('downloaded'));
    expect(await storedVariants('att-upload')).toEqual(['preview', 'thumbnail']);
  });

  it.each(['previews', 'recent'] as const)("keeps an excluded type's previews and never its file on the %s tier", async (tier) => {
    offlineFilesStore.setState({ tier });

    cacheRows(cachedRow('att-video', { contentType: 'video/mp4' }));

    await vi.waitFor(async () => expect(await statusOf('att-video')).toBe('downloaded'));
    expect(await storedVariants('att-video')).toEqual(['preview', 'thumbnail']);
  });

  // Tabs share one queue but each has its own cache, and the service starts before the tab's cache is restored.
  it("leaves rows this tab's cache lacks for a tab that has them, and downloads the older rows behind them", async () => {
    offlineFilesStore.setState({ tier: 'previews' });
    await attachmentsDb.downloadQueue.bulkAdd([
      makeQueueEntry({ id: 'att-other-tab-1', priority: -3 }),
      makeQueueEntry({ id: 'att-other-tab-2', priority: -2 }),
      makeQueueEntry({ id: 'att-older', priority: -1 }),
    ]);

    cacheRows(cachedRow('att-older'));

    await vi.waitFor(async () => expect(await statusOf('att-older')).toBe('downloaded'));
    expect(await attachmentsDb.downloadQueue.bulkGet(['att-other-tab-1', 'att-other-tab-2'])).toMatchObject([
      { status: 'pending', attempts: 0 },
      { status: 'pending', attempts: 0 },
    ]);
  });

  // A copy that outlives its file shows on this device a picture nobody else sees any more.
  it('must not show its copy of a file that was replaced: the copy is a miss until the new file is stored', async () => {
    offlineFilesStore.setState({ tier: 'previews' });
    const row = cachedRow('att-replaced');
    cacheRows(row);
    await vi.waitFor(async () => expect(await statusOf('att-replaced')).toBe('downloaded'));
    expect(await attachmentStorage.hasVariant('att-replaced', 'preview')).toBe(true);

    const { promise, resolve } = Promise.withResolvers<void>();
    downloadsMayRespond = promise;
    const fileReplacedAt = '2026-12-20T10:00:00.000Z';
    cacheRows({ ...row, keys: storedKeys('att-replaced-again'), fileReplacedAt });

    expect(await attachmentStorage.hasVariant('att-replaced', 'preview')).toBe(false);
    expect(await attachmentStorage.createBlobUrlWithVariant('att-replaced', 'preview')).toBeNull();

    resolve();
    await vi.waitFor(async () => expect((await attachmentsDb.blobs.get('att-replaced:preview'))?.fileReplacedAt).toBe(fileReplacedAt));
    expect(await attachmentStorage.hasVariant('att-replaced', 'preview')).toBe(true);
  });

  // A converted file served for the original makes a pasted .ts download as a PDF and a .png as WebP bytes.
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['original', ['converted'], null],
    ['original', ['converted', 'raw'], 'raw'],
    ['original', ['converted', 'original'], 'original'],
    ['converted', ['original'], 'original'],
    ['preview', ['converted', 'raw'], 'raw'],
    ['raw', ['converted', 'original'], null],
  ] as const)('responds to a request for %s on a device holding %j with %s, never another file', async (asked, stored, returned) => {
    for (const variant of stored) {
      await attachmentsDb.blobs.add({
        id: `att-chain:${variant}`,
        attachmentId: 'att-chain',
        variant,
        organizationId: ctx.organizationId,
        blob: new Blob([variant]),
        size: variant.length,
        contentType: 'text/plain',
        source: 'download',
        uploadStatus: 'uploaded',
        storedAt: new Date(),
        fileReplacedAt: null,
      });
    }
    const found = await attachmentStorage.createBlobUrlWithVariant('att-chain', asked, true);
    expect(found?.actualVariant ?? null).toBe(returned);
    if (found) URL.revokeObjectURL(found.url);
  });
});
