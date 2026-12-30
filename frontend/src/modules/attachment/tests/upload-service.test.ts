// review:unreviewed

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type AttachmentBlob, attachmentsDb, makeBlobKey } from '~/modules/attachment/offline/attachments-db';

vi.mock('shared', async () => ({ appConfig: (await import('~/modules/attachment/tests/test-setup')).mockAttachmentAppConfig }));
vi.mock('@tanstack/react-query', () => ({ onlineManager: { isOnline: () => true } }));

const getUploadToken = vi.fn();
const linkAttachmentKeys = vi.fn();
const replaceAttachmentFile = vi.fn();
const getAttachment = vi.fn();
vi.mock('sdk', () => ({
  getUploadToken: (...args: unknown[]) => getUploadToken(...args),
  linkAttachmentKeys: (...args: unknown[]) => linkAttachmentKeys(...args),
  replaceAttachmentFile: (...args: unknown[]) => replaceAttachmentFile(...args),
  getAttachment: (...args: unknown[]) => getAttachment(...args),
}));
const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { error: toastError } }));

/** Results of the fake Transloadit assembly; the stored keys come from them. */
let assemblyResults: Record<string, unknown[]> = {};
let assemblyOk = 'ASSEMBLY_COMPLETED';
const addedFiles: { meta: Record<string, unknown> }[] = [];
/** What happens on the device while a file is on its way to storage. */
let duringUpload: () => Promise<unknown> = async () => {};
vi.mock('@uppy/transloadit', () => ({ default: class {} }));
vi.mock('@uppy/core', () => ({
  Uppy: class {
    private readonly handlers = new Map<string, (payload: unknown) => void>();
    use() {
      return this;
    }
    on(event: string, handler: (payload: unknown) => void) {
      this.handlers.set(event, handler);
      return this;
    }
    addFile(file: { meta: Record<string, unknown> }) {
      addedFiles.push(file);
    }
    async upload() {
      await duringUpload();
      this.handlers.get('transloadit:complete')?.({ ok: assemblyOk, results: assemblyResults });
      return { successful: addedFiles.slice(-1) };
    }
    destroy() {}
  },
}));

const writeRows = vi.fn();
vi.mock('~/query/lists/write-rows', () => ({ writeRows: (...args: unknown[]) => writeRows(...args) }));
vi.mock('~/modules/attachment/query', () => ({ findAttachmentInCache: () => undefined }));
vi.mock('~/query/query-client', () => ({ queryClient: {} }));
vi.mock('~/lib/monitoring', () => ({ captureHandledError: vi.fn() }));

import { ApiError } from '~/lib/api';
import { sharedNamePrefix } from '~/lib/embedded-context';
import { uploadService } from '~/modules/attachment/offline/upload-service';
import { bindLocalUserDb } from '~/query/local-user-db';

bindLocalUserDb('test-user');

const attachmentId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';
const blobId = makeBlobKey(attachmentId, 'raw');
const cloudToken = { signed: { params: 'params', signature: 'signature' } };
const storedKey = `/org-1/user-1/${attachmentId}.png`;

const storeBlob = (
  uploadStatus: AttachmentBlob['uploadStatus'],
  fields: Partial<Pick<AttachmentBlob, 'replacesKey' | 'storedAt' | 'claimed'>> | null = null,
) =>
  attachmentsDb.blobs.put({
    id: blobId,
    attachmentId,
    variant: 'raw',
    organizationId: 'org-1',
    blob: new Blob(['png']),
    filename: 'shot.png',
    uploadContext: { templateId: 'attachment' },
    size: 3,
    contentType: 'image/png',
    source: 'upload',
    uploadStatus,
    uploadAttempts: 0,
    storedAt: new Date(),
    fileReplacedAt: null,
    ...fields,
  });

const blob = () => attachmentsDb.blobs.get(blobId);

beforeEach(async () => {
  await attachmentsDb.blobs.clear();
  vi.clearAllMocks();
  addedFiles.length = 0;
  duringUpload = async () => {};
  assemblyOk = 'ASSEMBLY_COMPLETED';
  assemblyResults = { ':original': [{ url: storedKey, original_id: 'upload-1', mime: 'image/png' }] };
});

describe('uploadService: files uploaded after their row was created', () => {
  it('uploads a pending file and links its keys to the row', async () => {
    await storeBlob('pending');
    getUploadToken.mockResolvedValue(cloudToken);
    linkAttachmentKeys.mockResolvedValue({ id: attachmentId });

    await uploadService.processPendingUploads();

    expect(addedFiles[0]?.meta).toEqual({ attachmentId });
    expect(linkAttachmentKeys).toHaveBeenCalledWith({
      path: { organizationId: 'org-1', attachmentId },
      body: { keys: { original: storedKey }, convertedContentType: null },
    });
    expect(writeRows).toHaveBeenCalledWith([{ id: attachmentId }]);
    expect(await blob()).toMatchObject({ uploadStatus: 'uploaded', cloudKeys: { original: storedKey }, keysLinkedAt: expect.any(Date) });
  });

  it('leaves a pending file pending when the server cannot be reached', async () => {
    await storeBlob('pending');
    getUploadToken.mockRejectedValue(new TypeError('Failed to fetch'));

    await uploadService.processPendingUploads();

    expect((await blob())?.uploadStatus).toBe('pending');
  });

  it('retries the link after a 404, a create still queued, without uploading the file again', async () => {
    await storeBlob('pending');
    getUploadToken.mockResolvedValue(cloudToken);
    linkAttachmentKeys.mockRejectedValueOnce(new ApiError({ status: 404 })).mockResolvedValueOnce({ id: attachmentId });

    await uploadService.processPendingUploads();
    expect(await blob()).toMatchObject({ uploadStatus: 'uploaded', linkAttempts: 1 });
    expect((await blob())?.keysLinkedAt).toBeUndefined();

    await uploadService.processPendingUploads();
    expect(addedFiles).toHaveLength(1);
    expect(linkAttachmentKeys).toHaveBeenCalledTimes(2);
    expect((await blob())?.keysLinkedAt).toEqual(expect.any(Date));
  });
});

describe('uploadService: an upload that ends without a stored file', () => {
  beforeEach(() => {
    getUploadToken.mockResolvedValue(cloudToken);
    linkAttachmentKeys.mockResolvedValue({ id: attachmentId });
  });

  // Transloadit reports a canceled assembly as complete: recorded as uploaded, the only copy could be deleted.
  it.each([
    ['a canceled assembly', 'ASSEMBLY_CANCELED', {}],
    ['an assembly without the original', 'ASSEMBLY_COMPLETED', { ':original': [] }],
  ])('keeps the file for a retry after %s', async (_, ok, results) => {
    await storeBlob('pending');
    assemblyOk = ok;
    assemblyResults = results;

    await uploadService.processPendingUploads();

    expect(await blob()).toMatchObject({ uploadStatus: 'failed', uploadAttempts: 1, nextRetryAt: expect.any(Date) });
    expect(linkAttachmentKeys).not.toHaveBeenCalled();
  });

  it('sends a file again whose upload was cut off by a closed page', async () => {
    await storeBlob('uploading', { claimed: true });

    await uploadService.processPendingUploads();

    expect(await blob()).toMatchObject({ uploadStatus: 'uploaded', keysLinkedAt: expect.any(Date) });
  });

  it('leaves a file alone that another page or a dialog is uploading', async () => {
    await storeBlob('uploading', { claimed: true });
    await navigator.locks.request(`${sharedNamePrefix}-upload:${blobId}`, () => uploadService.processPendingUploads());
    expect((await blob())?.uploadStatus).toBe('uploading');

    await storeBlob('uploading');
    await uploadService.processPendingUploads();
    expect((await blob())?.uploadStatus).toBe('uploading');
    expect(addedFiles).toHaveLength(0);
  });
});

describe('uploadService: a file that waits to replace a stored one', () => {
  const replacesKey = `/org-1/user-1/${attachmentId}-first.png`;
  const path = { organizationId: 'org-1', attachmentId };
  const replaceBody = { keys: { original: storedKey }, convertedContentType: null, filename: 'shot.png', contentType: 'image/png', size: 3 };
  const replacedRow = { id: attachmentId, keys: { original: storedKey }, fileReplacedAt: '2026-12-20T10:00:00.000Z' };

  beforeEach(() => {
    getUploadToken.mockResolvedValue(cloudToken);
    replaceAttachmentFile.mockResolvedValue(replacedRow);
  });

  // A link would be rejected for a row that holds a file, and this device alone would keep showing the replacement.
  it('takes the place of the file it identifies through the replace route, never through a link', async () => {
    await storeBlob('pending', { replacesKey, storedAt: new Date() });

    await uploadService.processPendingUploads();

    expect(replaceAttachmentFile).toHaveBeenCalledWith({ path, body: { ...replaceBody, replacesKey } });
    expect(linkAttachmentKeys).not.toHaveBeenCalled();
    expect(writeRows).toHaveBeenCalledWith([replacedRow]);
    expect(await blob()).toMatchObject({ fileReplacedAt: replacedRow.fileReplacedAt, keysLinkedAt: expect.any(Date) });
    expect((await blob())?.replacesKey).toBeUndefined();
  });

  it('is given up when the stored file changed since, with a notice, and the device shows the stored file again', async () => {
    await storeBlob('pending', { replacesKey, storedAt: new Date() });
    replaceAttachmentFile.mockRejectedValue(new ApiError({ status: 409, reason: 'file_changed' }));
    const theirs = { id: attachmentId, keys: { original: '/org-1/user-2/theirs.png' } };
    getAttachment.mockResolvedValue(theirs);

    await uploadService.processPendingUploads();

    expect(await blob()).toBeUndefined();
    expect(toastError).toHaveBeenCalledOnce();
    expect(writeRows).toHaveBeenCalledWith([theirs]);
  });

  it('stays on the device after a failure the server did not judge, and is sent again without a second upload', async () => {
    await storeBlob('pending', { replacesKey, storedAt: new Date() });
    replaceAttachmentFile.mockRejectedValueOnce(new ApiError({ status: 429 })).mockResolvedValueOnce(replacedRow);

    await uploadService.processPendingUploads();
    expect(await blob()).toMatchObject({ replacesKey, linkAttempts: 1 });
    expect((await blob())?.keysLinkedAt).toBeUndefined();
    expect(toastError).not.toHaveBeenCalled();

    await uploadService.processPendingUploads();
    expect(addedFiles).toHaveLength(1);
    expect((await blob())?.replacesKey).toBeUndefined();
  });

  // The second file waits under the first one's blob key: recorded as the first, the device would show a file no server holds.
  it('must not be recorded as the upload it interrupted: the later file is sent by a run of its own', async () => {
    await storeBlob('pending', { replacesKey, storedAt: new Date(1) });
    duringUpload = () => storeBlob('pending', { replacesKey, storedAt: new Date(2) });

    await uploadService.processPendingUploads();

    expect(replaceAttachmentFile).not.toHaveBeenCalled();
    expect(await blob()).toMatchObject({ uploadStatus: 'pending', replacesKey, storedAt: new Date(2) });

    duringUpload = async () => {};
    await uploadService.processPendingUploads();
    expect(replaceAttachmentFile).toHaveBeenCalledExactlyOnceWith({ path, body: { ...replaceBody, replacesKey } });
    expect((await blob())?.replacesKey).toBeUndefined();
  });
});
