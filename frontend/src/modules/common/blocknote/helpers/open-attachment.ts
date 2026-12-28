// review:unreviewed

import type { RefObject } from 'react';
import { attachmentIdOf } from 'shared/documents/text-from-block';
import { type FileKindName, fileKindOf, textFileTypeOf } from 'shared/file-kind';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { openAttachmentDialog, updateAttachmentDialog } from '~/modules/attachment/dialog/open-attachment-dialog';
import { getPendingUpload, PendingUploadError } from '~/modules/attachment/helpers/pending-uploads';
import {
  type RefContext,
  resolveAttachmentUrl,
  resolveBlockNoteFileRef,
  resolveOriginalFileUrl,
  signedTypeOf,
} from '~/modules/attachment/helpers/resolve-url';
import { editorPropsStore } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { editorInnerBlocks } from '~/modules/common/blocknote/helpers/table-cells';
import { type CustomBlock, type CustomBlockNoteEditor, isMediaBlock } from '~/modules/common/blocknote/types';
import { isTextFile } from '~/modules/common/file-placeholder';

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
    const below = mediaSlides(editorInnerBlocks(block), context);
    if (!isMediaBlock(block) || !block.props.url) return below;
    const { id, type, props } = block;
    // A text file's name picks the viewer, else `mimeType`; a block stored before that prop existed has only its block type.
    const slide = {
      id,
      url: '',
      filename: props.name,
      name: props.name,
      contentType: (type === 'file' && textFileTypeOf(props.name)) || props.mimeType || type,
      original: { url: props.url, attachmentId: props.attachmentId, context },
    };
    return [slide, ...below];
  });

// A block may show a thumbnail: the converted variant by attachment id, else the stored reference.
// A text file opens as uploaded: its converted variant is a PDF.
const fullSizeSlide = async (slide: MediaSlide): Promise<CarouselItemData> => {
  const { original } = slide;
  const isText = isTextFile(slide.contentType);
  try {
    const attachmentId = attachmentIdOf(original);
    const resolved = attachmentId ? await resolveAttachmentUrl(attachmentId, null, isText ? 'original' : 'converted') : null;
    if (resolved) return { ...slide, url: resolved.url, convertedContentType: resolved.convertedContentType };
    if (isText) return { ...slide, url: await resolveOriginalFileUrl(original, original.context) };
    const url = await resolveBlockNoteFileRef(original.url, original.context);
    return { ...slide, url, convertedContentType: signedTypeOf(url) };
  } catch (error) {
    if (error instanceof PendingUploadError) return { ...slide, pendingUpload: getPendingUpload(error.attachmentId) };
    return slide;
  }
};

// Any other file's shown URL may serve its converted PDF: its slide loads until `fullSizeSlide` brings the type
const opensAsShown: ReadonlySet<FileKindName> = new Set(['image', 'video', 'audio', 'pdf']);

/** Opens the media of `blocks` in a carousel at full size, at once with `at.shown`, else once their files resolve. */
export const openMediaBlocks = async (blocks: CustomBlock[], context: RefContext, at: OpenAt) => {
  const slides = mediaSlides(blocks, context);
  const shown = slides.flatMap((slide) => {
    const url = at.shown?.get(slide.id);
    return url ? [{ ...slide, url: opensAsShown.has(fileKindOf(slide.contentType)) ? url : '' }] : [];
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
