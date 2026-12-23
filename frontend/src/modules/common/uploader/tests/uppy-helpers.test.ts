// review:unreviewed

import 'fake-indexeddb/auto';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('sdk', () => ({ getUploadToken: vi.fn(async () => ({ params: null, signature: null })) }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { error: toastError, info: vi.fn() }, toastOffline: vi.fn() }));
// The real client reads `navigator.onLine`, which this environment lacks, and would report the page offline.
vi.mock('~/query/query-client', async () => ({ queryClient: new (await import('@tanstack/react-query')).QueryClient() }));

import { attachmentsDb } from '~/modules/attachment/offline/attachments-db';
import { createUppy } from '~/modules/common/uploader/helpers/uppy-helpers';
import { bindLocalUserDb } from '~/query/local-user-db';

bindLocalUserDb('test-user');

describe('a public image without cloud storage', () => {
  afterEach(async () => {
    toastError.mockClear();
    await attachmentsDb.blobs.clear();
  });

  it.each([
    ['a banner', { templateId: 'banner', organizationId: 'org-1' }],
    ['a thumbnail', { templateId: 'thumbnail' }],
  ] as const)('of %s is rejected with a toast, and nothing is stored on this device', async (_, tokenQuery) => {
    const uppy = await createUppy({ allowedFileTypes: appConfig.uploads.imageTypes, maxNumberOfFiles: 1 }, tokenQuery);
    const completed = vi.fn();
    uppy.on('transloadit:complete', completed);

    uppy.addFiles([{ name: 'image.png', type: 'image/png', data: new Blob(['png'], { type: 'image/png' }) }]);

    expect(uppy.getFiles()).toEqual([]);
    expect(toastError).toHaveBeenCalledOnce();
    expect(completed).not.toHaveBeenCalled();
    expect(await attachmentsDb.blobs.count()).toBe(0);
  });
});
