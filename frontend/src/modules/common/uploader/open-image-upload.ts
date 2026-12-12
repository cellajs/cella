// review status:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { uploadTemplates } from 'shared/transloadit-config';
import { getPublicFileUrl } from '~/modules/attachment/file-url';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { uploader } from '~/modules/common/uploader/use-uploader';

interface ImageUploadOptions {
  templateId: 'thumbnail' | 'banner';
  /** Without it the upload is personal. */
  organizationId?: string;
  /** The uploader dialog's title. */
  title: string;
  onUploaded: (url: string) => void;
  /** Omit it when there is no image or the caller has a delete button of its own. */
  onDelete?: () => void;
}

export const openImageUpload = ({ templateId, organizationId, title, onUploaded, onDelete }: ImageUploadOptions) => {
  if (!onlineManager.isOnline()) return toastOffline();

  const [resultStep] = uploadTemplates[templateId].use;
  uploader.getState().create({
    organizationId,
    plugins: ['webcam', 'image-editor', 'url'],
    // One picture, cropped and uploaded in one step
    restrictions: { maxNumberOfFiles: 1, allowedFileTypes: appConfig.uploads.imageTypes },
    templateId,
    onComplete(results) {
      const key = results[resultStep][0].url;
      if (key) onUploaded(getPublicFileUrl(key));
      uploader.getState().remove();
    },
    onDeleteImage:
      onDelete &&
      (() => {
        onDelete();
        uploader.getState().remove();
      }),
    title,
  });
};
