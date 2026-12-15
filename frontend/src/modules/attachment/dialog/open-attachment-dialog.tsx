// review:unreviewed

import { type ComponentProps, cloneElement, type ReactElement } from 'react';
import { AttachmentViewer, type CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { attachmentDialogId, attachmentDialogOptions } from '~/modules/attachment/dialog/params';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { lastTriggerRef, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

type OpenedViewer = ReactElement<ComponentProps<typeof AttachmentViewer>>;

interface OpenAttachmentDialogParams {
  attachmentIndex: number;
  attachments: CarouselItemData[];
  triggerRef?: TriggerRef;
}

/** Opens resolved attachments without URL state or deep linking; returns the viewer for `updateAttachmentDialog`. */
export function openAttachmentDialog({ attachmentIndex, attachments, triggerRef }: OpenAttachmentDialogParams): OpenedViewer {
  const viewer = <AttachmentViewer items={attachments} itemIndex={attachmentIndex} />;
  dialoger.getState().create(
    viewer,
    attachmentDialogOptions({
      id: attachmentDialogId,
      triggerRef: triggerRef ?? lastTriggerRef,
    }),
  );
  return viewer;
}

/** Replaces the items while `viewer` is still the open dialog's content. */
export function updateAttachmentDialog(viewer: OpenedViewer, attachments: CarouselItemData[]) {
  const dialog = dialoger.getState().get(attachmentDialogId);
  if (dialog?.open && dialog.content === viewer)
    dialoger.getState().update(attachmentDialogId, { content: cloneElement(viewer, { items: attachments }) });
}
