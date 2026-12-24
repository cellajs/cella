// review:unreviewed

import type { Attachment } from 'sdk';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { uploadService } from '~/modules/attachment/offline/upload-service';
import { writeRows } from '~/query/lists/write-rows';

/**
 * Puts `file` in the place of an attachment's stored file. This device shows it at once, as an upload made offline,
 * and the upload service stores it, when the device is online.
 */
export async function replaceAttachmentFile(attachment: Attachment, file: File): Promise<void> {
  const { original } = attachment.keys;
  if (original === undefined) throw new Error(`Attachment ${attachment.id} holds no file to replace`);

  await attachmentStorage.storeReplacement(attachment, file, original);
  // The row points to a file on this device until the server responds with the stored one.
  const waiting: Attachment = {
    ...attachment,
    keys: { original: '' },
    contentType: file.type,
    filename: file.name,
    size: file.size,
    convertedContentType: null,
  };
  writeRows([waiting]);
  void uploadService.processPendingUploads();
}
