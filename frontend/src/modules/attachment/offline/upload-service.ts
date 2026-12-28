// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { Uppy } from '@uppy/core';
import Transloadit, { type AssemblyResponse } from '@uppy/transloadit';
import i18n from 'i18next';
// biome-ignore lint/style/noRestrictedImports: runtime calls of a background service (cloud availability check, key link, file replace), not eligible for a React Query hook.
import { getAttachment, getUploadToken, linkAttachmentKeys, replaceAttachmentFile } from 'sdk';
import { appConfig } from 'shared';
import { transloaditService } from 'shared/upload-templates';
import { ApiError, isUpdateRequired } from '~/lib/api';
import { sharedNamePrefix } from '~/lib/embedded-context';
import { captureHandledError } from '~/lib/monitoring';
import { uploadedFileKeys } from '~/modules/attachment/helpers/parse-uploaded';
import { type AttachmentBlob, attachmentsDb } from '~/modules/attachment/offline/attachments-db';
import { groupBy } from '~/modules/attachment/offline/group-by';
import { isUploadCandidate } from '~/modules/attachment/offline/is-upload-candidate';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { findAttachmentInCache } from '~/modules/attachment/query';
import { toaster } from '~/modules/common/toaster/toaster';
import { freshAssemblyOptions } from '~/modules/common/uploader/helpers/fresh-assembly-options';
import { uploadResultsOf } from '~/modules/common/uploader/types';
import { writeRows } from '~/query/lists/write-rows';
import { getLocalUserDb } from '~/query/local-user-db';

/** Attempts to link an uploaded blob's keys to its row; a 404 waits for a create still queued offline. */
const linkAttemptLimit = 10;

const uploadIntervalMs = 60_000;

/** The browser frees an upload's lock with its page: a claimed file whose lock is free was cut off by a close or reload. */
const uploadLockOf = (blobId: string) => `${sharedNamePrefix}-upload:${blobId}`;

/** Absent on an insecure origin, where a cut-off upload stays claimed. */
const hasWebLocks = 'locks' in navigator;

/** Statuses that say nothing about the request: the session ended or the caller has to wait. The same request can pass later. */
const passingStatuses: ReadonlySet<number> = new Set([401, 408, 429]);

/**
 * Uploads pending local blobs, then links their keys to the attachment row so other devices can fetch the file.
 * A blob that waits to replace a stored file takes that file's place in the row.
 */
class AttachmentUploadService {
  private processing = false;
  /** A run was asked for while one was under way: a file stored meanwhile is sent without the wait for the interval. */
  private wakeAgain = false;

  start(): void {
    onlineManager.subscribe((online) => {
      if (online) void this.processPendingUploads();
    });
    setInterval(() => this.processPendingUploads(), uploadIntervalMs);
    void this.processPendingUploads();
  }

  async processPendingUploads(): Promise<void> {
    if (this.processing) {
      this.wakeAgain = true;
      return;
    }
    if (!onlineManager.isOnline()) return;
    if (!getLocalUserDb()) return;

    this.processing = true;

    try {
      for (const blob of await attachmentStorage.getUnlinkedUploads(linkAttemptLimit)) await this.linkBlobKeys(blob);
      await this.releaseCutOffUploads();

      const pending = await this.selectUploadCandidates();
      if (pending.length === 0) return;

      for (const [organizationId, blobs] of groupBy(pending, (blob) => blob.organizationId)) {
        await this.uploadOrganizationBlobs(organizationId, blobs);
      }
    } catch (error) {
      console.error('[UploadService] Upload run failed:', error);
      captureHandledError('attachment.upload_failed', error);
    } finally {
      this.processing = false;
      if (this.wakeAgain) {
        this.wakeAgain = false;
        void this.processPendingUploads();
      }
    }
  }

  private async releaseCutOffUploads(): Promise<void> {
    if (!hasWebLocks) return;
    for (const { id } of await attachmentStorage.getClaimedUploads()) {
      await navigator.locks.request(uploadLockOf(id), { ifAvailable: true }, (lock) => lock && attachmentStorage.releaseClaim(id));
    }
  }

  private async selectUploadCandidates(): Promise<AttachmentBlob[]> {
    const retryLimit = appConfig.localBlobStorage.uploadRetryAttempts;
    const now = Date.now();
    const candidates = await attachmentsDb.blobs.where('uploadStatus').anyOf('pending', 'failed').toArray();
    return candidates.filter((blob) => isUploadCandidate(blob, retryLimit, now));
  }

  private async checkCloudAvailability(organizationId: string): Promise<'available' | 'unconfigured' | 'unreachable'> {
    try {
      const token = await getUploadToken({ query: { templateId: 'attachment', organizationId } });
      return token.params && token.signature ? 'available' : 'unconfigured';
    } catch {
      return 'unreachable';
    }
  }

  private async uploadOrganizationBlobs(organizationId: string, blobs: AttachmentBlob[]): Promise<void> {
    const availability = await this.checkCloudAvailability(organizationId);
    // An unreachable server says nothing about cloud storage: the blobs stay pending for the next run.
    if (availability === 'unreachable') return;

    if (availability === 'unconfigured') {
      for (const blob of blobs) {
        // A row whose file is stored keeps it: a replacement that can never be sent would show on this device alone.
        if (blob.replacesKey === undefined) await attachmentStorage.updateUploadStatus(blob.id, 'local-only');
        else await this.dropReplacement(blob);
      }
      return;
    }

    for (const blob of blobs) {
      try {
        await this.uploadBlob(blob);
      } catch (error) {
        console.error(`[UploadService] Failed to upload blob ${blob.id}:`, error);
        await this.recordFailure(blob, error instanceof Error ? error.message : 'Upload failed');
      }
    }
  }

  /** A replacement stored during the upload waits under the same blob key: the failure is not its own. */
  private async recordFailure(blob: AttachmentBlob, message: string): Promise<void> {
    if (await attachmentStorage.holdsFile(blob)) await attachmentStorage.recordUploadFailure(blob.id, message);
  }

  /** A blob another page is uploading is left to that page. */
  private async uploadBlob(blob: AttachmentBlob): Promise<void> {
    if (!hasWebLocks) return this.sendBlob(blob);
    await navigator.locks.request(uploadLockOf(blob.id), { ifAvailable: true }, (lock) => lock && this.sendBlob(blob));
  }

  private async sendBlob(blob: AttachmentBlob): Promise<void> {
    if (!(await attachmentStorage.claimUpload(blob, appConfig.localBlobStorage.uploadRetryAttempts))) return;

    const uppy = new Uppy({ autoProceed: false, allowMultipleUploadBatches: false });
    const completed: { assembly?: AssemblyResponse } = {};
    const templateId = blob.uploadContext?.templateId ?? 'attachment';

    try {
      uppy.use(Transloadit, {
        service: transloaditService,
        waitForEncoding: true,
        alwaysRunAssembly: true,
        assemblyOptions: () => freshAssemblyOptions({ templateId, organizationId: blob.organizationId }),
      });
      uppy.on('transloadit:complete', (assembly) => {
        completed.assembly = assembly;
      });

      uppy.addFile({ name: blob.filename || `${blob.id}.bin`, type: blob.contentType, data: blob.blob, meta: { attachmentId: blob.attachmentId } });

      const result = await uppy.upload();

      if (!result) {
        await this.recordFailure(blob, 'Upload returned no result');
        return;
      }

      if (result.successful && result.successful.length > 0) {
        // The event says the assembly ended: a canceled or failed one stored no file.
        const { assembly } = completed;
        if (assembly?.ok !== 'ASSEMBLY_COMPLETED') {
          await this.recordFailure(blob, `Assembly ended as ${assembly?.ok ?? assembly?.error ?? 'unknown'}`);
          return;
        }

        // Only the attachment template has a row to link; other templates' files are referenced by their own forms.
        if (templateId !== 'attachment') {
          await attachmentStorage.recordUploaded(blob.id);
          return;
        }

        const results = uploadResultsOf<'attachment'>(assembly);
        const [original] = results[':original'] ?? [];
        if (!original?.url) {
          await this.recordFailure(blob, 'Assembly stored no original file');
          return;
        }

        // A replacement stored during the upload is sent by a run of its own.
        if (!(await attachmentStorage.holdsFile(blob))) return;

        const { keys, convertedContentType } = uploadedFileKeys(results, original);
        await attachmentStorage.recordUploadedWithKeys(blob.id, keys, convertedContentType);
        await this.linkBlobKeys({ ...blob, cloudKeys: keys, cloudConvertedContentType: convertedContentType, linkAttempts: 0 });
      } else if (result.failed && result.failed.length > 0) {
        const file = result.failed[0];
        const errorMessage = typeof file.error === 'string' ? file.error : 'Upload failed';
        await this.recordFailure(blob, errorMessage);
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      await this.recordFailure(blob, errorMessage);
      console.error(`[UploadService] Blob ${blob.id} error:`, error);
    } finally {
      uppy.destroy();
    }
  }

  /** Sync carries the attachment row with the linked keys to every cache. */
  private async linkBlobKeys(blob: AttachmentBlob): Promise<void> {
    const original = blob.cloudKeys?.original;
    if (!blob.cloudKeys || !original) return;

    const path = { organizationId: blob.organizationId, attachmentId: blob.attachmentId };
    const keys = { ...blob.cloudKeys, original };
    const convertedContentType = blob.cloudConvertedContentType ?? null;
    const { replacesKey, contentType, size } = blob;

    try {
      if (replacesKey === undefined) {
        const attachment = await linkAttachmentKeys({ path, body: { keys, convertedContentType } });
        await attachmentStorage.recordKeysLinked(blob.id);
        return writeRows([attachment]);
      }
      const filename = blob.filename ?? findAttachmentInCache(blob.attachmentId)?.filename ?? 'file';
      const attachment = await replaceAttachmentFile({ path, body: { keys, convertedContentType, replacesKey, filename, contentType, size } });
      // The blob takes the row's new stamp before the row arrives: the row then finds its file on this device.
      await attachmentStorage.recordReplaced(blob, attachment);
      writeRows([attachment]);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null;
      // The API of another release cannot read this request: the page's next release sends it, and the wait spends no attempt.
      if (isUpdateRequired(error)) return;

      const judged = status !== null && status < 500 && !passingStatuses.has(status);

      // The file changed since, or the row is gone or no longer the caller's to update.
      if (replacesKey !== undefined && judged) return this.dropReplacement(blob, error instanceof ApiError && error.reason === 'file_changed');

      // The row already holds a stored file, which other devices can fetch.
      if (status === 409) return attachmentStorage.recordKeysLinked(blob.id);

      // A 404 can be a create still queued offline; any other judged request is rejected for good.
      const isPermanent = judged && status !== 404;
      const attempts = isPermanent ? linkAttemptLimit : (blob.linkAttempts ?? 0) + 1;
      await attachmentStorage.recordLinkFailure(blob.id, error instanceof Error ? error.message : 'Link failed', attempts);
    }
  }

  /** Gives up a replacement the server will never take: this device shows the stored file again, and says so. */
  private async dropReplacement(blob: AttachmentBlob, changedSince = false): Promise<void> {
    // A replacement stored since gets a response of its own.
    if (!(await attachmentStorage.holdsFile(blob))) return;
    await attachmentStorage.dropReplacement(blob.attachmentId);
    toaster.error(i18n.t(changedSince ? 'c:file_replaced_elsewhere.text' : 'c:file_not_replaced.text'));

    // The cached row identifies the file that waited on this device; a row that is gone leaves through sync.
    const path = { organizationId: blob.organizationId, attachmentId: blob.attachmentId };
    await getAttachment({ path }).then(
      (attachment) => writeRows([attachment]),
      () => {},
    );
  }
}

export const uploadService = new AttachmentUploadService();
