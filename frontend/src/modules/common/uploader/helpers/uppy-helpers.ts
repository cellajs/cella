// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { type Body, type Meta, Uppy } from '@uppy/core';
import ScreenCapture from '@uppy/screen-capture';
import ThumbnailGenerator from '@uppy/thumbnail-generator';
import Transloadit, { COMPANION_ALLOWED_HOSTS, COMPANION_URL } from '@uppy/transloadit';
import Url from '@uppy/url';
import Webcam, { type WebcamOptions } from '@uppy/webcam';
import { t } from 'i18next';
// biome-ignore lint/style/noRestrictedImports: runtime token fetcher inside Uppy assembly callback; not eligible for a React Query hook.
import { getUploadToken, type UploadToken } from 'sdk';
import { appConfig } from 'shared';
import { transloaditService } from 'shared/upload-templates';
import { uploadStorage } from 'shared/upload-visibility';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import slugify from 'slugify';
import { isNetworkError } from '~/lib/api';
import type { UploadStatus } from '~/modules/attachment/offline/attachments-db';
import { toaster, toastOffline } from '~/modules/common/toaster/toaster';
import { freshAssemblyOptions } from '~/modules/common/uploader/helpers/fresh-assembly-options';
import { prepareFilesForOffline, recordUploadsFailed, recordUploadsStored, storeUploadBlobs } from '~/modules/common/uploader/helpers/offline-files';
import type { CustomUppy, CustomUppyFile, Plugins, UploadRestrictions, UploadTokenQuery } from '~/modules/common/uploader/types';
import { getLocalUserDb } from '~/query/local-user-db';

const cleanFileName = (name: string): string => {
  const originalName = name || 'na';
  const lastDotIndex = originalName.lastIndexOf('.');
  const hasExtension = lastDotIndex !== -1;
  const baseName = hasExtension ? originalName.slice(0, lastDotIndex) : originalName;
  const extension = hasExtension ? originalName.slice(lastDotIndex) : '';
  return `${slugify(baseName, { lower: true, strict: true, replacement: '-' })}${extension}`;
};

/** Stores each blob in IndexedDB before it uploads; a public template rejects files while it cannot upload. */
export const createUppy = async (restrictions: UploadRestrictions, tokenQuery: UploadTokenQuery): Promise<CustomUppy> => {
  let cloudToken: UploadToken | null = null;
  let hasCloudUpload = false;
  // `local-only` means the server has no cloud storage; offline or a failed token request leaves `pending`.
  let localStatus: UploadStatus = appConfig.has.uploads ? 'pending' : 'local-only';

  try {
    if (appConfig.has.uploads && onlineManager.isOnline()) {
      cloudToken = await getUploadToken({ query: tokenQuery });
      // Transloadit is configured only when both params and signature come back
      hasCloudUpload = !!(cloudToken?.params && cloudToken?.signature);
      if (!hasCloudUpload) localStatus = 'local-only';
    }
  } catch (error) {
    if (!isNetworkError(error)) console.error('Failed to get upload token:', error);
  }

  // Others read a public image from the public bucket, so a copy on this device serves no one
  const isPublic = uploadStorage(tokenQuery.templateId).publicBucket;
  const rejectsWithoutCloud = () => {
    const canWaitHere = !isPublic && getLocalUserDb() !== null;
    if (canWaitHere || (hasCloudUpload && onlineManager.isOnline())) return false;
    if (onlineManager.isOnline()) toaster.error(t('c:restrict_image_upload'));
    else toastOffline('c:offline.upload');
    return true;
  };

  const { maxFileBytes } = appConfig.uploads;
  const uppy: CustomUppy = new Uppy({
    restrictions: { ...restrictions, maxFileSize: maxFileBytes, maxTotalFileSize: restrictions.maxNumberOfFiles * maxFileBytes },
    onBeforeFileAdded: (file) => (rejectsWithoutCloud() ? false : onBeforeFileAdded(file)),
    onBeforeUpload: (files) => {
      // The connection can drop between adding a file and uploading it
      if (rejectsWithoutCloud()) return false;
      for (const file of Object.values(files)) {
        const cleanName = cleanFileName(file.name || 'file');
        file.name = cleanName;
        file.meta.name = cleanName;
      }
      return files;
    },
  });

  // The rows show it, and the offline path stores it as the file's address
  uppy.use(ThumbnailGenerator, { thumbnailWidth: 200, waitForThumbnailsBeforeUpload: false });

  uppy.on('upload', async (_uploadId, uploadFiles) => {
    // With cloud upload, localStatus is 'pending': offline the files wait for the connection
    if (!hasCloudUpload || !onlineManager.isOnline()) {
      const assembly = await prepareFilesForOffline(uploadFiles, tokenQuery, localStatus);
      uppy.cancelAll();
      uppy.emit('transloadit:complete', assembly);
      return;
    }

    // Stored as `uploading` for a retry on failure: the upload service would upload a `pending` blob a second time
    const { organizationId, templateId } = tokenQuery;
    const localFiles = uploadFiles.filter((file) => !file.isRemote);
    if (organizationId && getLocalUserDb()) await storeUploadBlobs(localFiles, organizationId, templateId, 'uploading');
  });

  if (hasCloudUpload) {
    // The token above only tells whether cloud upload is on: the dialog may stay open past the token's expiry.
    uppy.use(Transloadit, {
      service: transloaditService,
      waitForEncoding: true,
      alwaysRunAssembly: true,
      assemblyOptions: () => freshAssemblyOptions(tokenQuery),
    });

    uppy.on('transloadit:complete', async (assembly) => {
      // Skip offline assemblies (already marked correctly)
      if (assembly.assembly_id?.startsWith('offline_')) return;
      if (assembly.ok === 'ASSEMBLY_COMPLETED') return recordUploadsStored(assembly);

      // The files of a canceled assembly fail as an assembly error fails them: the event says it ended, not that it stored them.
      for (const file of uppy.getFiles()) uppy.emit('upload-error', file, new Error(t('c:upload_failed')));
      await recordUploadsFailed(assembly, `Assembly ended as ${assembly.ok ?? assembly.error ?? 'unknown'}`);
    });

    uppy.on('transloadit:assembly-error', async (assembly, error) => {
      await recordUploadsFailed(assembly, error?.message || 'Upload failed');
    });
  }

  return uppy;
};

const onBeforeFileAdded = (file: CustomUppyFile) => {
  // Uppy's own file id only has to be unique within this Uppy instance
  file.id = nanoid();
  // Generate the attachment id up front so the local blob is stored under the id its row will get
  file.meta.attachmentId = generateId();
  return file;
};

const webmVideo = 'video/webm;codecs=vp9';

/** True when the restrictions let a recorded video in: a capture panel offers recording only then. */
export const takesVideo = (uppy: CustomUppy) => {
  const types = uppy.opts.restrictions.allowedFileTypes;
  return !types || types.some((type) => type === '*/*' || type.startsWith('video/'));
};

export const registerUppyPlugins = (uppy: CustomUppy, plugins: Plugins) => {
  if (plugins.includes('webcam')) {
    const webcamOptions: WebcamOptions<Meta, Body> = { videoConstraints: { width: 1280, height: 720 }, preferredVideoMimeType: webmVideo };
    if (!takesVideo(uppy)) webcamOptions.modes = ['picture'];
    uppy.use(Webcam, webcamOptions);
  }
  if (plugins.includes('url')) uppy.use(Url, { companionUrl: COMPANION_URL, companionAllowedHosts: COMPANION_ALLOWED_HOSTS });
  if (plugins.includes('screen-capture')) uppy.use(ScreenCapture, { preferredVideoMimeType: webmVideo });
};

/**
 * Adds the file a link points to, which Companion fetches; the Url plugin's own form calls the same method.
 * @returns the added file's id, or undefined when the link fails or a restriction rejects the file.
 */
export const addLinkFile = (uppy: CustomUppy, link: string): Promise<string | undefined> => {
  const plugin = uppy.getPlugin('Url');
  if (!plugin) throw new Error('Url plugin is not registered');
  // biome-ignore lint/complexity/useLiteralKeys: `addFile` is private in the plugin's types
  return plugin['addFile'](link);
};
