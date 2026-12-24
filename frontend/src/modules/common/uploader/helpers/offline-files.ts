// review:unreviewed

import type { AssemblyResponse } from '@uppy/transloadit';
import { t } from 'i18next';
import type { UploadTemplateId } from 'shared';
import { uploadTemplates } from 'shared/transloadit-config';
import { makeBlobKey, type UploadStatus } from '~/modules/attachment/offline/attachments-db';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { toaster } from '~/modules/common/toaster/toaster';
import type { CustomUppyFile, UploadTokenQuery } from '~/modules/common/uploader/types';

/** Transloadit returns in `user_meta` the id that `onBeforeFileAdded` generated and the blob is stored under. */
const attachmentIdOf = (upload: { user_meta?: Record<string, unknown> }): string | undefined => {
  const id = upload.user_meta?.attachmentId;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
};

export const recordUploadsStored = async (assembly: AssemblyResponse) => {
  for (const upload of assembly.uploads || []) {
    const attachmentId = attachmentIdOf(upload);
    if (attachmentId) await attachmentStorage.recordUploaded(makeBlobKey(attachmentId, 'raw'));
  }
};

export const recordUploadsFailed = async (assembly: AssemblyResponse, errorMessage: string) => {
  for (const upload of assembly.uploads || []) {
    const attachmentId = attachmentIdOf(upload);
    if (attachmentId) await attachmentStorage.recordUploadFailure(makeBlobKey(attachmentId, 'raw'), errorMessage);
  }
};

export const storeUploadBlobs = async (files: CustomUppyFile[], organizationId: string, templateId: UploadTemplateId, status: UploadStatus) => {
  for (const file of files) {
    // `onBeforeFileAdded` generates the id; Uppy's own file id identifies no attachment.
    if (!file.meta.attachmentId) throw new Error('Upload file carries no attachment id');
    await attachmentStorage.storeUploadBlob(file, file.meta.attachmentId, organizationId, status, { templateId });
  }
};

/** Stores the files on this device for the upload service to send later, and returns a completed assembly. */
export const prepareFilesForOffline = async (
  files: CustomUppyFile[],
  { organizationId, templateId }: UploadTokenQuery,
  uploadStatus: UploadStatus,
): Promise<AssemblyResponse> => {
  const [resultStep] = uploadTemplates[templateId].use;

  if (!organizationId) throw new Error('organizationId required for local storage');

  await storeUploadBlobs(files, organizationId, templateId, uploadStatus);

  toaster.info(t('c:saved_on_this_device'));

  const localFiles = files.map((file) => {
    const basename = file.meta.name.replace(`.${file.extension}`, '');
    const type = file.type.split('/')[0] || 'file';

    const userMeta = Object.fromEntries(Object.entries(file.meta || {}).map(([key, value]) => [key, String(value)]));

    return {
      as: '',
      basename,
      cost: 0,
      exec_time: 0,
      ext: file.extension,
      field: 'file',
      from_batch_import: false,
      id: file.id,
      is_temp_url: false,
      is_tus_file: false,
      md5hash: '',
      meta: {},
      mime: file.type,
      name: file.meta.name,
      original_id: file.id,
      original_basename: basename,
      original_name: file.meta.name,
      original_md5hash: '',
      original_path: '',
      queue: '',
      queue_time: 0,
      execTime: 0,
      queueTime: 0,
      localId: file.id,
      size: file.size || file.data?.size || 0,
      // Uppy makes a preview for an image only: any other file has no address until it is uploaded.
      url: file.preview ?? null,
      ssl_url: file.preview ?? null,
      tus_upload_url: '',
      type,
      user_meta: userMeta,
    };
  });

  const totalBytes = localFiles.reduce((total, file) => total + file.size, 0);

  return {
    ok: 'ASSEMBLY_COMPLETED',
    assembly_id: `offline_${Date.now()}`,
    assembly_url: '',
    assembly_ssl_url: '',
    start_date: new Date().toISOString(),
    execution_duration: 0,
    bytes_received: totalBytes,
    bytes_expected: totalBytes,
    uploads: localFiles,
    results: { [resultStep]: localFiles },
  };
};
