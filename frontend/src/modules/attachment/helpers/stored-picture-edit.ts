// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import type { PictureEdit } from '~/modules/attachment/annotate-mode';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { replaceAttachmentDialogFile } from '~/modules/attachment/dialog/open-attachment-dialog';
import { replaceAttachmentFile } from '~/modules/attachment/helpers/replace-file';
import { resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { pictureFileName } from '~/modules/common/annotator/picture-file';

export type StoredItem = CarouselItemData & { original: NonNullable<CarouselItemData['original']> };

/**
 * The picture to edit: the file as uploaded, or offline the converted copy this device keeps, which is smaller.
 * @throws When neither loads.
 */
async function loadPicture(attachment: Attachment, { original }: StoredItem): Promise<Blob> {
  const url = await resolveOriginalFileUrl(original, original.context);
  const response = url ? await fetch(url).catch(() => null) : null;
  // Typed by the row: storage may respond with a general type, and the edit is written as the type it reads
  if (response?.ok) return new Blob([await response.blob()], { type: attachment.contentType });

  const kept = onlineManager.isOnline() ? null : await attachmentStorage.getVariantBlob(attachment.id, 'converted');
  if (!kept) throw new Error(`The file of attachment ${attachment.id} did not load`);
  return new Blob([kept.blob], { type: kept.contentType });
}

/** The edit of a stored picture: the edited picture takes the file's place for everyone, and the viewer's item shows it at once. */
export const storedPictureEdit = (attachment: Attachment, item: StoredItem): PictureEdit => ({
  load: async () => ({ picture: await loadPicture(attachment, item) }),
  keep: async ({ blob }) => {
    const type = blob.type || attachment.contentType;
    await replaceAttachmentFile(attachment, new File([blob], pictureFileName(attachment.filename, type), { type }));
    const url = await attachmentStorage.getSharedBlobUrl(attachment.id, 'raw', false);
    if (url) replaceAttachmentDialogFile(item.id, { url, isLocal: true, convertedContentType: null });
  },
});
