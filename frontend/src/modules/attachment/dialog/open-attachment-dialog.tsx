// review:unreviewed

import { type ComponentProps, cloneElement, isValidElement, type ReactElement } from 'react';
import type { PictureEdit } from '~/modules/attachment/annotate-mode';
import { AttachmentViewer, type CarouselItemData, type ViewerAction } from '~/modules/attachment/attachment-viewer';
import { attachmentDialogId, attachmentDialogOptions } from '~/modules/attachment/dialog/params';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import type { OverlayOnClose } from '~/modules/common/overlay/store-helpers';
import { lastTriggerRef, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

type OpenedViewer = ReactElement<ComponentProps<typeof AttachmentViewer>>;

interface OpenAttachmentDialogOptions {
  attachmentIndex: number;
  attachments: CarouselItemData[];
  triggerRef?: TriggerRef;
  actions?: (item: CarouselItemData) => ViewerAction[];
  pictureEdit?: (item: CarouselItemData) => PictureEdit | null;
  onClose?: OverlayOnClose;
}

// Keys each opening: an update reaches the viewer it was opened with, through every clone of it
let openings = 0;

/** Opens resolved attachments without URL state or deep linking; returns the viewer for `updateAttachmentDialog`. */
export function openAttachmentDialog({
  attachmentIndex,
  attachments,
  triggerRef,
  actions,
  pictureEdit,
  onClose,
}: OpenAttachmentDialogOptions): OpenedViewer {
  openings += 1;
  const viewer = <AttachmentViewer key={openings} items={attachments} itemIndex={attachmentIndex} actions={actions} pictureEdit={pictureEdit} />;
  dialoger.getState().create(
    viewer,
    attachmentDialogOptions({
      id: attachmentDialogId,
      triggerRef: triggerRef ?? lastTriggerRef,
      onClose,
    }),
  );
  return viewer;
}

/**
 * Replaces the items while the dialog still shows the opening that returned `viewer`.
 * `attachmentIndex` is the slide shown when the shown item is gone, as after a remove.
 */
export function updateAttachmentDialog(viewer: OpenedViewer, attachments: CarouselItemData[], attachmentIndex?: number) {
  const content = dialoger.getState().get(attachmentDialogId)?.content;
  if (!isValidElement(content) || content.key !== viewer.key) return;
  const props = attachmentIndex === undefined ? { items: attachments } : { items: attachments, itemIndex: attachmentIndex };
  dialoger.getState().update(attachmentDialogId, { content: cloneElement(viewer, props) });
}

/** Gives one item of the open viewer another file, where a fixed list of items opened it; a viewer that follows its rows shows it by itself. */
export function replaceAttachmentDialogFile(itemId: string, file: Pick<CarouselItemData, 'url' | 'isLocal' | 'convertedContentType'>) {
  const content = dialoger.getState().get(attachmentDialogId)?.content;
  if (!isValidElement<ComponentProps<typeof AttachmentViewer>>(content) || content.type !== AttachmentViewer) return;
  const items = content.props.items.map((item) => (item.id === itemId ? { ...item, ...file } : item));
  dialoger.getState().update(attachmentDialogId, { content: cloneElement(content, { items }) });
}
