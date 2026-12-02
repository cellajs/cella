import { type ComponentProps, cloneElement, type ReactElement } from 'react';
import { AttachmentsCarousel, type CarouselItemData } from '~/modules/attachment/attachments-carousel';
import { attachmentDialogId, attachmentDialogOptions } from '~/modules/attachment/dialog/params';
import { dialoger, type TriggerRef } from '~/modules/common/dialoger/use-dialoger';
import { fallbackContentRef } from '~/utils/fallback-content-ref';

type OpenedViewer = ReactElement<ComponentProps<typeof AttachmentsCarousel>>;

interface OpenAttachmentDialogParams {
  attachmentIndex: number;
  attachments: CarouselItemData[];
  triggerRef?: TriggerRef;
}

/** Open resolved cloud or blob attachments without URL-driven dialog state or deep linking; answers the viewer for `updateAttachmentDialog`. */
export function openAttachmentDialog({ attachmentIndex, attachments, triggerRef }: OpenAttachmentDialogParams): OpenedViewer {
  const viewer = <AttachmentsCarousel items={attachments} isDialog itemIndex={attachmentIndex} saveInSearchParams={false} />;
  dialoger.getState().create(
    viewer,
    attachmentDialogOptions({
      id: attachmentDialogId,
      triggerRef: triggerRef ?? fallbackContentRef,
    }),
  );
  return viewer;
}

/** Replaces the items of an opened viewer while it is still open: a close or a later open leaves the dialog alone. */
export function updateAttachmentDialog(viewer: OpenedViewer, attachments: CarouselItemData[]) {
  const dialog = dialoger.getState().get(attachmentDialogId);
  if (dialog?.open && dialog.content === viewer)
    dialoger.getState().update(attachmentDialogId, { content: cloneElement(viewer, { items: attachments }) });
}
