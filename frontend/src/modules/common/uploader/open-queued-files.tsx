// review:unreviewed

import { TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { textFileTypeOf } from 'shared/file-kind';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { openAttachmentDialog, updateAttachmentDialog } from '~/modules/attachment/dialog/open-attachment-dialog';
import { attachmentDialogId } from '~/modules/attachment/dialog/params';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { previewKindOf, recordedLevelsOf } from '~/modules/common/uploader/queued-media';
import { queuedPictureEdit } from '~/modules/common/uploader/queued-picture-edit';
import type { CustomUppy, CustomUppyFile } from '~/modules/common/uploader/types';
import { Button } from '~/modules/ui/button';

interface OpenQueuedFilesOptions {
  uppy: CustomUppy;
  fileId: string;
  /** Pictures take Draw and Crop, which edit the queued file. */
  editable: boolean;
}

/** Opens the queued files the attachment viewer draws at `fileId`, with Remove in its header, and follows the queue until it closes. */
export function openQueuedFiles({ uppy, fileId, editable }: OpenQueuedFilesOptions) {
  const urls = new Map<Blob, string>();
  const urlOf = (blob: Blob) => {
    const url = urls.get(blob) ?? URL.createObjectURL(blob);
    urls.set(blob, url);
    return url;
  };
  const itemsOf = (): CarouselItemData[] =>
    uppy.getFiles().flatMap((file) =>
      previewKindOf(file) && file.data instanceof Blob
        ? {
            id: file.id,
            url: urlOf(file.data),
            name: file.name,
            filename: file.name,
            // A text format reads by its name: a browser gives some no type
            contentType: textFileTypeOf(file.name) ?? file.type,
            levels: recordedLevelsOf(file) ?? undefined,
          }
        : [],
    );

  let items = itemsOf();
  // A removed file hands its place to the next one, or the last one when it was last
  const onRemoved = (file: CustomUppyFile) => {
    const index = items.findIndex((item) => item.id === file.id);
    items = itemsOf();
    if (!items.length) return dialoger.getState().remove(attachmentDialogId);
    updateAttachmentDialog(viewer, items, Math.min(Math.max(index, 0), items.length - 1));
  };

  // An edited file is another blob: its item takes that blob's URL
  const showEdited = () => {
    items = itemsOf();
    updateAttachmentDialog(viewer, items);
  };

  const viewer = openAttachmentDialog({
    attachments: items,
    attachmentIndex: Math.max(
      items.findIndex((item) => item.id === fileId),
      0,
    ),
    actions: (item) => <RemoveQueuedFile uppy={uppy} fileId={item.id} />,
    pictureEdit: editable ? (item) => queuedPictureEdit(uppy, item.id, showEdited) : undefined,
    onClose: () => {
      uppy.off('file-removed', onRemoved);
      for (const url of urls.values()) URL.revokeObjectURL(url);
    },
  });
  uppy.on('file-removed', onRemoved);
}

function RemoveQueuedFile({ uppy, fileId }: { uppy: CustomUppy; fileId: string }) {
  const { t } = useTranslation();

  return (
    <Button variant="ghost" size="icon-xs" aria-label={t('c:remove')} className="-my-1 shrink-0" onClick={() => uppy.removeFile(fileId)}>
      <TrashIcon className="size-5" />
    </Button>
  );
}
