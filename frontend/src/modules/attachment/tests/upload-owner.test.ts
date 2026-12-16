// review:unreviewed

import 'fake-indexeddb/auto';
import type { Body, Meta, PluginOpts } from '@uppy/core';
import type { AssemblyResponse } from '@uppy/transloadit';
import type { Attachment } from 'sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  /** The attachment ids each assembly uploaded, in the order the assemblies started. */
  assemblies: [] as string[][],
  holdFirstAssembly: null as Promise<void> | null,
  /** The stored key of each attachment row the server holds, null for a row created offline. */
  rows: new Map<string, string | null>(),
  refusedLinks: [] as number[],
}));

vi.mock('@uppy/transloadit', async () => {
  const { BasePlugin } = await import('@uppy/core');
  class FakeTransloadit extends BasePlugin<PluginOpts & { assemblyOptions: () => Promise<unknown> }, Meta, Body> {
    override id = 'Transloadit';
    override type = 'uploader';
    override install() {
      this.uppy.addUploader(this.run);
    }
    override uninstall() {
      this.uppy.removeUploader(this.run);
    }
    // Like Transloadit, each assembly stores its files under keys of its own.
    run = async (fileIds: string[]) => {
      await this.opts.assemblyOptions();
      const files = fileIds.map((fileId) => this.uppy.getFile(fileId));
      const run = fake.assemblies.push(files.map((file) => String(file.meta.attachmentId)));
      if (run === 1 && fake.holdFirstAssembly) await fake.holdFirstAssembly;
      const uploads = files.map((file) => ({
        url: `/org-1/user-1/${run}-${String(file.meta.attachmentId)}.png`,
        original_id: `upload-${run}`,
        original_name: file.name,
        mime: 'image/png',
        size: 3,
        user_meta: { attachmentId: file.meta.attachmentId },
      }));
      // A test mock: the assembly carries only the fields the upload paths read
      const assembly = { ok: 'ASSEMBLY_COMPLETED', assembly_id: `assembly-${run}`, uploads, results: { ':original': uploads } };
      this.uppy.emit('transloadit:complete', assembly as unknown as AssemblyResponse);
    };
  }
  return { default: FakeTransloadit, COMPANION_URL: '', COMPANION_ALLOWED_HOSTS: '' };
});

vi.mock('@tanstack/react-query', () => ({ onlineManager: { isOnline: () => true } }));
vi.mock('sdk', async () => {
  const { ApiError } = await import('~/lib/api');
  return {
    getUploadToken: async () => ({ params: 'params', signature: 'signature' }),
    // Answers like the server: a 404 when no row exists yet, a 409 when the row holds other keys.
    linkAttachmentKeys: async ({ path, body }: { path: { attachmentId: string }; body: { keys: Attachment['keys'] } }) => {
      const stored = fake.rows.get(path.attachmentId);
      const status = stored === undefined ? 404 : stored !== null && stored !== body.keys.original ? 409 : null;
      if (status) {
        fake.refusedLinks.push(status);
        throw new ApiError({ status });
      }
      fake.rows.set(path.attachmentId, body.keys.original);
      return { id: path.attachmentId };
    },
  };
});
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { error: vi.fn(), info: vi.fn() }, toastOffline: vi.fn() }));
vi.mock('~/modules/user/user-store', () => ({ userStore: { getState: () => ({ user: { id: 'user-1' } }) } }));
vi.mock('~/modules/attachment/query', () => ({ findAttachmentInCache: () => ({ tenantId: 'tenant-1' }) }));
vi.mock('~/query/lists/write-rows', () => ({ writeRows: vi.fn() }));
vi.mock('~/query/query-client', () => ({ queryClient: {} }));
vi.mock('~/query/lists/org-tenant-ids', () => ({ getTenantIdForOrg: () => 'tenant-1' }));
vi.mock('~/lib/monitoring', () => ({ captureHandledError: vi.fn() }));

import { appConfig } from 'shared';
import { uploadAttachmentFiles } from '~/modules/attachment/helpers/upload-file';
import { attachmentsDb } from '~/modules/attachment/offline/attachments-db';
import { uploadService } from '~/modules/attachment/offline/upload-service';
import { bindLocalUserDb } from '~/query/local-user-db';

bindLocalUserDb('test-user');
// A file goes to the cloud only while the config has uploads on, which a new app's config leaves off
appConfig.has.uploads = true;

const storedBlob = async () => (await attachmentsDb.blobs.toArray())[0];
// A loaded machine takes seconds over what an idle one does in milliseconds
const patience = { timeout: 15_000 };

describe('a file uploaded online', () => {
  beforeEach(async () => {
    await attachmentsDb.blobs.clear();
    fake.assemblies.length = 0;
    fake.rows.clear();
    fake.refusedLinks.length = 0;
  });

  it('is uploaded once when the upload service runs while it uploads, and its link is never refused', async () => {
    let releaseFirstAssembly = () => {};
    fake.holdFirstAssembly = new Promise((resolve) => {
      releaseFirstAssembly = resolve;
    });

    const uploading = uploadAttachmentFiles([new File(['png'], 'shot.png', { type: 'image/png' })], 'org-1');
    await vi.waitUntil(storedBlob, patience);

    // Stands in for a timer tick, a reconnect or a service start in any tab while the file is on its way
    await uploadService.processPendingUploads();
    releaseFirstAssembly();
    const [attachment] = await uploading;
    // The row the caller creates next (`persistAttachments`) holds the keys of its own upload
    fake.rows.set(attachment.id, attachment.keys.original);
    await vi.waitUntil(async () => (await storedBlob())?.uploadStatus === 'uploaded', patience);
    await uploadService.processPendingUploads();

    expect({ assemblies: fake.assemblies, refusedLinks: fake.refusedLinks }).toEqual({ assemblies: [[attachment.id]], refusedLinks: [] });
  }, 40_000);
});

describe('a file added offline', () => {
  const attachmentId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';

  beforeEach(async () => {
    await attachmentsDb.blobs.clear();
    fake.assemblies.length = 0;
    fake.holdFirstAssembly = null;
    fake.refusedLinks.length = 0;
    fake.rows.clear();
    fake.rows.set(attachmentId, null);
    await attachmentsDb.blobs.add({
      id: `${attachmentId}:raw`,
      attachmentId,
      variant: 'raw',
      organizationId: 'org-1',
      blob: new Blob(['png']),
      filename: 'shot.png',
      uploadContext: { templateId: 'attachment' },
      size: 3,
      contentType: 'image/png',
      source: 'upload',
      uploadStatus: 'pending',
      uploadAttempts: 0,
      nextRetryAt: null,
      lastError: null,
      storedAt: new Date(),
    });
  });

  it('is uploaded once when the upload services of two tabs run on the same reconnect', async () => {
    // A second module graph is a second tab: its own upload service on the same per-user database
    vi.resetModules();
    const otherTab = await import('~/modules/attachment/offline/upload-service');
    await (await import('~/query/local-user-db')).bindLocalUserDb('test-user').open();

    await Promise.all([uploadService.processPendingUploads(), otherTab.uploadService.processPendingUploads()]);

    expect({ assemblies: fake.assemblies, refusedLinks: fake.refusedLinks }).toEqual({ assemblies: [[attachmentId]], refusedLinks: [] });
  }, 40_000);
});
