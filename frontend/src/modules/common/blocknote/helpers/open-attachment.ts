// review:unreviewed

import type { RefObject } from 'react';
import { attachmentIdOf } from 'shared/documents/text-from-block';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { openAttachmentDialog, updateAttachmentDialog } from '~/modules/attachment/dialog/open-attachment-dialog';
import { getPendingUpload, PendingUploadError } from '~/modules/attachment/helpers/pending-uploads';
import { type RefContext, resolveAttachmentUrl, resolveBlockNoteFileRef } from '~/modules/attachment/helpers/resolve-url';
import { editorPropsStore } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { type CustomBlock, type CustomBlockNoteEditor, isMediaBlock } from '~/modules/common/blocknote/types';

type TriggerRef = RefObject<HTMLDivElement | null>;
type MediaSlide = CarouselItemData & { original: NonNullable<CarouselItemData['original']> };

interface OpenAt {
  /** The block whose media the carousel starts at; else the first slide. */
  blockId?: string;
  triggerRef?: TriggerRef;
  /** Block id to the URL its media already shows: the carousel opens with these at once. */
  shown?: ReadonlyMap<string, string>;
}

const openMediaCarousel = (attachments: CarouselItemData[], blockId?: string, triggerRef?: TriggerRef) => {
  const attachmentIndex = Math.max(
    0,
    attachments.findIndex(({ id }) => id === blockId),
  );
  return openAttachmentDialog({ attachmentIndex, attachments, triggerRef });
};

/** A slide per media block with a reference, in document order; `url` is set once resolved. */
const mediaSlides = (blocks: CustomBlock[], context: RefContext): MediaSlide[] =>
  blocks.flatMap((block) => {
    const below = mediaSlides(block.children, context);
    if (!isMediaBlock(block) || !block.props.url) return below;
    const { id, type, props } = block;
    // `mimeType` picks the viewer; a block stored before that prop existed has only its block type.
    const slide = {
      id,
      url: '',
      filename: props.name,
      name: props.name,
      contentType: props.mimeType || type,
      original: { url: props.url, attachmentId: props.attachmentId, context },
    };
    return [slide, ...below];
  });

// A block may show a thumbnail: the converted variant by attachment id, else the stored reference
const fullSizeSlide = async (slide: MediaSlide): Promise<CarouselItemData> => {
  try {
    const attachmentId = attachmentIdOf(slide.original);
    const fullSize = attachmentId ? (await resolveAttachmentUrl(attachmentId, null, 'converted'))?.url : undefined;
    return { ...slide, url: fullSize ?? (await resolveBlockNoteFileRef(slide.original.url, slide.original.context)) };
  } catch (error) {
    if (error instanceof PendingUploadError) return { ...slide, pendingUpload: getPendingUpload(error.attachmentId) };
    return slide;
  }
};

/** Opens the media of `blocks` in a carousel at full size, at once with `at.shown`, else once their files resolve. */
export const openMediaBlocks = async (blocks: CustomBlock[], context: RefContext, at: OpenAt) => {
  const slides = mediaSlides(blocks, context);
  const shown = slides.flatMap((slide) => {
    const url = at.shown?.get(slide.id);
    return url ? [{ ...slide, url }] : [];
  });
  const viewer = shown.length ? openMediaCarousel(shown, at.blockId, at.triggerRef) : undefined;
  // A slide with neither a file nor a pending upload to explain would spin forever.
  const full = (await Promise.all(slides.map(fullSizeSlide))).filter(({ url, pendingUpload }) => url || pendingUpload);
  if (viewer) updateAttachmentDialog(viewer, full);
  else if (full.length) openMediaCarousel(full, at.blockId, at.triggerRef);
};

/** Opens the editor's media in a carousel, starting at the media of block `blockId`. */
export const openAttachment = (editor: CustomBlockNoteEditor, blockId?: string, triggerRef?: TriggerRef) =>
  openMediaBlocks(editor.document, editorPropsStore(editor).state.files, { blockId, triggerRef });
