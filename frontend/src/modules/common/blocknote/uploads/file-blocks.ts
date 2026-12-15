// review:unreviewed

import type { Attachment } from 'sdk';
import type { MediaBlockProps } from '~/modules/common/blocknote/custom-elements/media/media-props';
import {
  type BlockNoteMediaMode,
  type CustomBlock,
  type CustomBlockNoteEditor,
  type EditorMedia,
  isMediaBlock,
  type MediaUpload,
} from '~/modules/common/blocknote/types';
import { mediaTypeOf } from '~/modules/common/blocknote/uploads/file-facts';

/** An editor's media in an attachment upload mode: every file it adds becomes a row. */
export interface AttachmentMedia extends EditorMedia {
  tenantId: string;
  upload: Extract<MediaUpload, { persist: unknown }>;
}

export const isAttachmentMedia = (media: EditorMedia | undefined): media is AttachmentMedia =>
  !!media?.tenantId && !!media.upload && 'persist' in media.upload;

/** What a media block holds once its file is known. */
export type FileBlockProps = Pick<MediaBlockProps, 'name' | 'url'> &
  Partial<Pick<MediaBlockProps, 'attachmentId' | 'mimeType' | 'size' | 'width' | 'height' | 'excerpt'>>;

/** By id, or in a public mode by its public-bucket key: the preview or converted variant, else the original. */
export const attachmentBlockProps = (attachment: Attachment, mediaMode: BlockNoteMediaMode): FileBlockProps => {
  const { keys, id, filename, contentType, size } = attachment;
  const publicKey = contentType.startsWith('image/') ? keys.preview || keys.converted || keys.original : keys.converted || keys.original;
  const url = mediaMode !== 'private-attachment' && attachment.publicBucket ? publicKey : id;
  return { name: filename, url, attachmentId: id, mimeType: contentType, size };
};

/** The first file fills `targetBlockId`, whose type stays; without that block, all files go after the last block. */
export const writeFileBlocks = (editor: CustomBlockNoteEditor, files: FileBlockProps[], targetBlockId: string) => {
  editor.transact(() => {
    const target = editor.getBlock(targetBlockId);
    let reference = target ?? editor.document[editor.document.length - 1];
    for (const [index, props] of files.entries()) {
      if (index === 0 && target) {
        // The target may hold a lost upload's file: none of that file's props may stay.
        const known = Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined));
        const replaced = { attachmentId: '', mimeType: '', size: 0, width: 0, height: 0, excerpt: '', ...known };
        reference = editor.updateBlock(target, { props: replaced });
      } else if (reference) [reference] = editor.insertBlocks([{ type: mediaTypeOf(props.name, props.mimeType), props }], reference, 'after');
    }
  });
};

export const isEmptyParagraph = (block: CustomBlock) =>
  block.type === 'paragraph' && Array.isArray(block.content) && block.content.length === 0 && block.children.length === 0;

export const addFileBlocks = (editor: CustomBlockNoteEditor, files: FileBlockProps[], atBlockId: string) => {
  const blocks = files.map((props) => ({ type: mediaTypeOf(props.name, props.mimeType), props }));
  editor.transact(() => {
    const at = editor.getBlock(atBlockId);
    if (at && isEmptyParagraph(at)) editor.replaceBlocks([at], blocks);
    else editor.insertBlocks(blocks, at ?? editor.document[editor.document.length - 1], 'after');
  });
};

// A next paste continues after these files; a new line between two files would split their group.
export const placeCaretAfter = (editor: CustomBlockNoteEditor, blockId: string) => {
  if (!editor.getBlock(blockId)) return;
  let last = blockId;
  let next = editor.getNextBlock(blockId);
  while (next && isMediaBlock(next)) {
    last = next.id;
    next = editor.getNextBlock(next);
  }
  const target = next && Array.isArray(next.content) ? next : editor.insertBlocks([{ type: 'paragraph' }], last, 'after')[0];
  editor.setTextCursorPosition(target, 'start');
};
