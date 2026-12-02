import { docToBlocks, insertBlocks } from '@blocknote/core';
import i18n from 'i18next';
import type { Attachment } from 'sdk';
import { mediaBlockTypes } from 'shared/blocknote';
import { generateId } from 'shared/utils/entity-id';
import { splitFileName, textFileTypeOf } from 'shared/utils/file-kind';
import { type Transaction, XmlElement, XmlFragment } from 'yjs';
import { discardAttachments } from '~/modules/attachment/helpers/persist-attachments';
import { uploadAttachmentFiles } from '~/modules/attachment/helpers/upload-file';
import type { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import {
  flagUploading,
  mediaUploadsExtension,
  setUploadFallbacks,
  trackUpload,
} from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { documentGuardKey, documentRoom, fileBlockRoom } from '~/modules/common/blocknote/document-guard-extension';
import { excerptLength } from '~/modules/common/blocknote/helpers/pasted-text';
import {
  applyChanges,
  changeWithinLimit,
  type DocumentChange,
  documentState,
  excerptOf,
  type InsertedBlocks,
  replaceBlock,
  textFormatOf,
  withinDocumentLimit,
} from '~/modules/common/blocknote/helpers/text-file';
import {
  type BlockNoteMediaMode,
  type CustomBlock,
  type CustomBlockMediaTypes,
  type CustomBlockNoteEditor,
  type EditorMedia,
  isMediaBlock,
  type MediaUpload,
} from '~/modules/common/blocknote/types';
import { toaster } from '~/modules/common/toaster/toaster';

/** An editor's media in an attachment upload mode: every file it adds becomes a row. */
export type AttachmentMedia = EditorMedia & { upload: Extract<MediaUpload, { persist: unknown }> };

export const isAttachmentMedia = (media: EditorMedia | undefined): media is AttachmentMedia => !!media?.upload && 'persist' in media.upload;

/** What a media block holds once its file is known. */
export interface FileBlockProps {
  name: string;
  url: string;
  attachmentId?: string;
  mimeType?: string;
  size?: number;
  width?: number;
  height?: number;
  excerpt?: string;
}

/** The block type a file of this content type becomes; a text format's name makes a file whatever its type (`.ts` as an MPEG video). */
const mediaTypeOf = (name: string | undefined, mimeType: string | undefined): CustomBlockMediaTypes => {
  if (textFileTypeOf(name)) return 'file';
  if (mimeType?.startsWith('image/')) return 'image';
  if (mimeType?.startsWith('video/')) return 'video';
  if (mimeType?.startsWith('audio/')) return 'audio';
  return 'file';
};

/**
 * An attachment as a block: referenced by id, or by cloud key in a public mode whose upload is in the public bucket
 * (images the mid-size preview, other types the converted variant, never the full-size file).
 */
export const attachmentBlockProps = (attachment: Attachment, mediaMode: BlockNoteMediaMode): FileBlockProps => {
  const { keys, id, filename, contentType, size } = attachment;
  const publicKey = contentType.startsWith('image/') ? keys.preview || keys.converted || keys.original : keys.converted || keys.original;
  const url = mediaMode !== 'private-attachment' && attachment.publicBucket ? publicKey : id;
  return { name: filename, url, attachmentId: id, mimeType: contentType, size };
};

/** Read an image blob's intrinsic pixel size by decoding it locally; returns null when it cannot decode. */
const measureImageBlobSize = (blob: Blob): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      const size = image.naturalWidth > 0 && image.naturalHeight > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : null;
      URL.revokeObjectURL(url);
      resolve(size);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    image.src = url;
  });

// A format the browser cannot play may never answer: its video then takes one tile.
const videoMetadataTimeoutMs = 5_000;

/** Read a video blob's frame size from its metadata, rotation applied (a phone video reads as portrait); null when the browser cannot read it in time. */
const measureVideoBlobSize = (blob: Blob): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    const finish = (size: { width: number; height: number } | null) => {
      clearTimeout(timer);
      // Without a load the element keeps the media it fetched, the file's bytes included
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(size);
    };
    const timer = setTimeout(() => finish(null), videoMetadataTimeoutMs);
    video.onloadedmetadata = () =>
      finish(video.videoWidth > 0 && video.videoHeight > 0 ? { width: video.videoWidth, height: video.videoHeight } : null);
    video.onerror = () => finish(null);
    video.preload = 'metadata';
    video.muted = true;
    video.src = url;
  });

/** What only the file itself tells: an image's or a video's pixel size, a text file's first lines. A binary file under a text name shows none. */
export const readFileFacts = async (blob: Blob, mimeType: string | undefined, name?: string): Promise<Partial<FileBlockProps>> => {
  const type = mediaTypeOf(name, mimeType);
  if (type === 'image') return (await measureImageBlobSize(blob)) ?? {};
  if (type === 'video') return (await measureVideoBlobSize(blob)) ?? {};
  const format = textFormatOf(name ?? '', mimeType);
  if (!format) return {};
  // A character takes at most four bytes in UTF-8
  const excerpt = excerptOf(await blob.slice(0, excerptLength * 4).text(), format);
  return excerpt.includes('\u0000') || excerpt.includes('\uFFFD') ? {} : { excerpt };
};

/**
 * Writes uploaded files into the document: the first fills `targetBlockId`, which keeps its block type, the others
 * follow it. Every file stays referenced: with the target gone (an editor remount dropped it) they go after the last block.
 */
export const writeFileBlocks = (editor: CustomBlockNoteEditor, files: FileBlockProps[], targetBlockId: string) => {
  editor.transact(() => {
    const target = editor.getBlock(targetBlockId);
    let reference = target ?? editor.document[editor.document.length - 1];
    for (const [index, props] of files.entries()) {
      if (index === 0 && target) {
        // The target may hold another file, a lost upload's: nothing that file told stays
        const known = Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined));
        const replaced = { attachmentId: '', mimeType: '', size: 0, width: 0, height: 0, excerpt: '', ...known };
        reference = editor.updateBlock(target, { props: replaced });
      } else if (reference) [reference] = editor.insertBlocks([{ type: mediaTypeOf(props.name, props.mimeType), props }], reference, 'after');
    }
  });
};

const isEmptyParagraph = (block: CustomBlock) =>
  block.type === 'paragraph' && Array.isArray(block.content) && block.content.length === 0 && block.children.length === 0;

/** Puts uploaded files in after `atBlockId`, or in its place when it is an empty paragraph; with it gone, after the last block. */
export const addFileBlocks = (editor: CustomBlockNoteEditor, files: FileBlockProps[], atBlockId: string) => {
  const blocks = files.map((props) => ({ type: mediaTypeOf(props.name, props.mimeType), props }));
  editor.transact(() => {
    const at = editor.getBlock(atBlockId);
    if (at && isEmptyParagraph(at)) editor.replaceBlocks([at], blocks);
    else editor.insertBlocks(blocks, at ?? editor.document[editor.document.length - 1], 'after');
  });
};

// A next paste goes on after this one, with no block selected (`undoSelectionExtension`); a new line between two files would split their group.
const placeCaretAfter = (editor: CustomBlockNoteEditor, blockId: string) => {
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

interface InsertFilesOptions {
  /** Where the files go; without it, where the cursor is. */
  at?: { blockId: string; placement: 'before' | 'after' };
  /** The blocks a file's content goes in as when its upload fails, and a stored document holds while it uploads, within `putInLimits`; else its block is taken out. */
  fallback?: (file: File) => InsertedBlocks | undefined;
}

const once = <T>(make: () => T) => {
  let made: { value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
};

/** The document to store: a block waiting for its upload holds its fallback within `putInLimits`, or nothing, never a file that may not arrive. */
export const settledDocument = (editor: CustomBlockNoteEditor): CustomBlock[] => {
  const current = editor.document;
  const waiting = waitingBlocks(editor, current);
  if (waiting.length === 0) return current;
  const fallbacks = editor.getExtension(mediaUploadsExtension)?.store.state.fallbacks;
  // Applied, never dispatched: the editor's own document stays as it is
  let settled = documentState(editor);
  for (const id of waiting) {
    const fallback = fallbacks?.get(id)?.();
    settled = (fallback && withinDocumentLimit(settled, [replaceBlock(id, fallback)])) || applyChanges(settled, [replaceBlock(id, [])]);
  }
  return docToBlocks<typeof customSchema.blockSchema, typeof customSchema.inlineContentSchema, typeof customSchema.styleSchema>(settled.doc);
};

const waitsForUpload = (uploading: ReadonlySet<string>, block: CustomBlock) => uploading.has(block.id) && isMediaBlock(block) && !block.props.url;

const waitingBlocks = (editor: CustomBlockNoteEditor, blocks: CustomBlock[]) => {
  const uploading = editor.getExtension(mediaUploadsExtension)?.store.state.uploading;
  const waiting: string[] = [];
  const collect = (list: CustomBlock[]) => {
    for (const block of list) {
      if (uploading && waitsForUpload(uploading, block)) waiting.push(block.id);
      collect(block.children);
    }
  };
  if (uploading?.size) collect(blocks);
  return waiting;
};

/** The ids of the waiting blocks `settledDocument` puts pasted content in for, what makes it cost, in the order their uploads started: found by id, without reading the whole document. */
export const waitingFallbackIds = (editor: CustomBlockNoteEditor): string[] => {
  const state = editor.getExtension(mediaUploadsExtension)?.store.state;
  if (!state?.fallbacks.size) return [];
  return [...state.uploading].filter((id) => {
    const block = state.fallbacks.has(id) && editor.getBlock(id);
    return !!block && waitsForUpload(state.uploading, block);
  });
};

const outOfHistory =
  (change: DocumentChange): DocumentChange =>
  (tr) => {
    tr.setMeta('addToHistory', false);
    change(tr);
  };

// Out of the history: undo then takes back the text put in, never a block without its file.
const takeOut = (id: string) => outOfHistory(replaceBlock(id, []));

const putInFallback = (editor: CustomBlockNoteEditor, id: string, fallback: InsertedBlocks | undefined) =>
  !!fallback && changeWithinLimit(editor, [(tr) => void insertBlocks(tr, fallback, id, 'before'), takeOut(id)]);

/** Puts in each waiting block's fallback as a failed upload does, without a toast; a block without one, or past the limit, stays. */
export const settleUploads = (editor: CustomBlockNoteEditor) => {
  const fallbacks = editor.getExtension(mediaUploadsExtension)?.store.state.fallbacks;
  for (const id of waitingBlocks(editor, editor.document)) putInFallback(editor, id, fallbacks?.get(id)?.());
};

// Not the origin of an editor's binding, which its undo tracks: an undo never takes back a file an upload's end wrote in
const uploadEndOrigin = Symbol('upload-end');

const isElement = (node: unknown): node is XmlElement => node instanceof XmlElement;

const blockContainerOf = (node: XmlFragment | XmlElement, blockId: string): XmlElement | undefined => {
  for (const child of node.toArray().filter(isElement)) {
    if (child.nodeName === 'blockContainer' && child.getAttribute('id') === blockId) return child;
    const found = blockContainerOf(child, blockId);
    if (found) return found;
  }
  return undefined;
};

// y-prosemirror keeps a node's attributes as they are: props set here read back as `updateBlock` writes them
const writeBlockProps = (fragment: XmlFragment, blockId: string, props: Partial<FileBlockProps>) => {
  const content: XmlElement<Record<string, string | number>> | undefined = blockContainerOf(fragment, blockId)
    ?.toArray()
    .find((child): child is XmlElement => isElement(child) && child.nodeName !== 'blockGroup');
  if (!content || !mediaBlockTypes.has(content.nodeName)) return false;
  fragment.doc?.transact(() => {
    for (const [key, value] of Object.entries(props)) if (value !== undefined) content.setAttribute(key, value);
  }, uploadEndOrigin);
  return true;
};

const emptyParagraph = () => {
  const container = new XmlElement('blockContainer');
  container.setAttribute('id', crypto.randomUUID());
  container.insert(0, [new XmlElement('paragraph')]);
  return container;
};

// Its nested blocks stay, a level up, as `replaceBlock` leaves them in an open editor
const takeOutOfDocument = (fragment: XmlFragment, blockId: string) => {
  const container = blockContainerOf(fragment, blockId);
  const group = container?.parent;
  if (!container || !(group instanceof XmlElement)) return false;
  const nested = container.toArray().find((child): child is XmlElement => isElement(child) && child.nodeName === 'blockGroup');
  const lifted = (nested?.toArray() ?? []).filter(isElement).map((child) => child.clone());
  const holder = group.parent;
  fragment.doc?.transact(() => {
    // The editor drops a group without a block, and the document with it: a nested group goes with its last block, the document keeps an empty line
    if (lifted.length === 0 && group.length === 1 && holder instanceof XmlElement) holder.delete(holder.toArray().indexOf(group), 1);
    else {
      if (lifted.length === 0 && group.length === 1) lifted.push(emptyParagraph());
      const index = group.toArray().indexOf(container);
      group.delete(index, 1);
      group.insert(index, lifted);
    }
  }, uploadEndOrigin);
  return true;
};

// A put back file goes after the last block: nothing a colleague wrote meanwhile moves
const appendFileBlocks = (fragment: XmlFragment, files: FileBlockProps[]) => {
  const group = fragment.get(0);
  if (!(group instanceof XmlElement)) return false;
  const blocks = files.map((props) => {
    const content = new XmlElement(mediaTypeOf(props.name, props.mimeType));
    // y-prosemirror keeps numbers as numbers, as `writeBlockProps` writes them
    const attributes: XmlElement<Record<string, string | number>> = content;
    for (const [key, value] of Object.entries(props)) if (value !== undefined) attributes.setAttribute(key, value);
    const container = new XmlElement('blockContainer');
    container.setAttribute('id', generateId());
    container.insert(0, [content]);
    return container;
  });
  fragment.doc?.transact(() => group.insert(group.length, blocks), uploadEndOrigin);
  return true;
};

// A colleague's Remove, where no claim reached them, takes out a block whose file still uploads: the end tells this tab, and this tab's own undo or Remove stays silent
const watchRemovals = (fragment: XmlFragment | null, blockIds: string[]) => {
  const removed = new Set<string>();
  const doc = fragment?.doc;
  if (!fragment || !doc) return { removed, stop: () => {} };
  const containers = new Map(blockIds.map((id) => [id, blockContainerOf(fragment, id)]));
  const check = (transaction: Transaction) => {
    for (const [id, container] of containers) {
      if (container && !container._item?.deleted) continue;
      // A move deletes a block's container and makes another with its id
      const found = blockContainerOf(fragment, id);
      if (found) containers.set(id, found);
      else if (container) {
        containers.delete(id);
        if (!transaction.local) removed.add(id);
      }
    }
  };
  doc.on('afterTransaction', check);
  return { removed, stop: () => doc.off('afterTransaction', check) };
};

// Only a lost file, and one taken out elsewhere, is named in a toast: a gone block was removed in this tab (an undo, a Remove, a paste put in as text as its editor went)
type BlockEnd = 'filled' | 'text' | 'gone' | 'removed' | 'lost';

/** Adds a block per file at once and fills each in as one upload sends them all, outside the history: one undo takes a block out. */
export async function insertFiles(
  editor: CustomBlockNoteEditor,
  files: File[],
  media: AttachmentMedia,
  { at, fallback }: InsertFilesOptions = {},
): Promise<void> {
  // The upload fills in an excerpt, an address and ids later, which the document guard lets through: their room is kept now, wherever they are written
  let room = documentRoom(editor);
  let fitting = 0;
  for (const file of files) {
    room -= fileBlockRoom(file);
    if (room < 0) break;
    fitting += 1;
  }
  if (fitting === 0) {
    toaster.warning(i18n.t('c:paste_too_large'), { description: i18n.t('c:paste_too_large.text') });
    return;
  }
  if (fitting < files.length) {
    toaster.warning(i18n.t('c:files_left_out.text', { count: files.length - fitting }));
    return insertFiles(editor, files.slice(0, fitting), media, { at, fallback });
  }
  const anchor = (at && editor.getBlock(at.blockId)) || editor.getTextCursorPosition().block;
  const placeholders = files.map((file) => ({
    // Other editors read from this UUID v7 when the upload began (`uploadStartOf`)
    id: generateId(),
    type: mediaTypeOf(file.name, file.type),
    props: { name: file.name, mimeType: file.type, size: file.size },
  }));
  const blockIds = placeholders.map(({ id }) => id);
  // Flagged before they go in: the first write of the document already holds their fallbacks (`settledDocument`)
  const fallbacks = fallback && files.map((file) => once(() => fallback(file)));
  if (fallbacks) setUploadFallbacks(editor, blockIds, (index) => fallbacks[index]);
  flagUploading(editor, blockIds, true);
  const fillsEmptyParagraph = !at && isEmptyParagraph(anchor);
  // A caret at a block's start puts the files before it, as the caret after an earlier paste of files sits there
  const atBlockStart = !at && editor.transact((tr) => tr.selection.empty && tr.selection.$from.parentOffset === 0);
  try {
    if (fillsEmptyParagraph) editor.replaceBlocks([anchor], placeholders);
    else editor.insertBlocks(placeholders, anchor, at?.placement ?? (atBlockStart ? 'before' : 'after'));
  } catch (error) {
    setUploadFallbacks(editor, blockIds);
    flagUploading(editor, blockIds, false);
    throw error;
  }
  if (!at) placeCaretAfter(editor, blockIds[blockIds.length - 1]);

  const uploads = () => editor.getExtension(mediaUploadsExtension)?.store.state;
  const hold = uploads()?.holdDocument(blockIds) ?? null;
  const removals = watchRemovals(hold?.fragmentNow() ?? null, blockIds);
  const endTracking = trackUpload();
  const removedFiles: { attachment: Attachment; props: FileBlockProps }[] = [];

  const fillIn = (props: Partial<FileBlockProps>[]) =>
    editor.transact((tr) => {
      // Its room was kept as the block went in
      tr.setMeta('addToHistory', false).setMeta(documentGuardKey, 'measured');
      return props.map((blockProps, index): BlockEnd => {
        const block = editor.getBlock(blockIds[index]);
        if (block) editor.updateBlock(block, { props: blockProps });
        return block ? 'filled' : 'gone';
      });
    });

  // Once its editor unmounted, the end goes into the held document; null where nothing written reaches a server, undefined where a standalone editor took its document along
  const endDocument = () => {
    if (hold && !hold.saves()) return null;
    if (!uploads()?.unmounted) return 'editor';
    return hold ? hold.fragment() : undefined;
  };

  const reportLost = (ends: BlockEnd[]) => {
    const lost = files.filter((_, index) => ends[index] === 'lost');
    if (lost.length === 0) return;
    if (!hold) return void toaster.error(i18n.t('c:upload_failed'));
    const name = hold.label();
    const text =
      lost.length === 1
        ? i18n.t('c:upload_lost.text', { file: lost[0].name, name })
        : i18n.t('c:upload_lost_counted.text', { count: lost.length, name });
    const open = uploads()?.unmounted && !hold.deleted() && media.upload.openEntity;
    toaster.error(text, open ? { actionProps: { children: i18n.t('c:open'), onClick: open } } : undefined);
  };

  const facts = Promise.all(files.map((file) => readFileFacts(file, file.type, file.name)));
  void facts
    .then((read) => {
      if (read.some((fact) => Object.keys(fact).length > 0)) fillIn(read);
    })
    .catch(() => {});

  const succeed = async (): Promise<BlockEnd[]> => {
    const [uploaded, read] = await Promise.all([uploadAttachmentFiles(files, media.organizationId), facts]);
    // The upload stores a slug of each name; the row and the block keep the name the file came with.
    const attachments = uploaded.map((attachment, index) => ({ ...attachment, name: splitFileName(files[index].name).base || attachment.name }));
    // A block names its row only once the row exists: a host keeps only the ids of rows it finds.
    await media.upload.persist(attachments);
    const props = attachments.map((attachment, index) => {
      const { name: _slug, ...blockProps } = attachmentBlockProps(attachment, media.upload.mediaMode);
      return { ...blockProps, ...read[index] };
    });
    const end = endDocument();
    const document = end instanceof Promise ? await end : end;
    const write = (blockProps: Partial<FileBlockProps>, index: number): BlockEnd => {
      if (document === null) return 'lost';
      return document instanceof XmlFragment && writeBlockProps(document, blockIds[index], blockProps) ? 'filled' : 'gone';
    };
    const ends = (document === 'editor' ? fillIn(props) : props.map(write)).map((end, index): BlockEnd => {
      if (end !== 'gone' || !removals.removed.has(blockIds[index])) return end;
      removedFiles.push({ attachment: attachments[index], props: { name: files[index].name, ...props[index] } });
      return 'removed';
    });
    const unused = attachments.filter((_, index) => ends[index] !== 'filled' && ends[index] !== 'removed');
    if (unused.length && media.tenantId) discardAttachments(unused, { tenantId: media.tenantId, organizationId: media.organizationId });
    return ends;
  };

  // The hold and the rows of what another client took out stay until the toast closes: Put back writes them in again
  const offerPutBack = () => {
    if (!hold || removedFiles.length === 0) return false;
    const name = hold.label();
    const [first] = removedFiles;
    const text =
      removedFiles.length === 1
        ? i18n.t('c:upload_removed.text', { file: first.props.name, name })
        : i18n.t('c:upload_removed_counted.text', { count: removedFiles.length, name });
    const putBackFiles = async () => {
      const fragment = await hold.fragment();
      return (
        !!fragment &&
        appendFileBlocks(
          fragment,
          removedFiles.map(({ props }) => props),
        )
      );
    };
    let putBack: Promise<boolean> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      void (putBack ?? Promise.resolve(false)).then((wrote) => {
        const rows = removedFiles.map(({ attachment }) => attachment);
        if (!wrote && media.tenantId) discardAttachments(rows, { tenantId: media.tenantId, organizationId: media.organizationId });
        hold.release();
      });
    };
    const id = toaster.error(text, {
      timeout: 0,
      actionProps: {
        children: i18n.t('c:put_back'),
        onClick: () => {
          if (!putBack) putBack = putBackFiles();
          toaster.close(id);
        },
      },
      onClose: close,
    });
    return true;
  };

  const fail = async (error: unknown): Promise<BlockEnd[]> => {
    console.error('Upload error:', error);
    // Put in for real below: a stored document must not hold them twice meanwhile
    setUploadFallbacks(editor, blockIds);
    const end = endDocument();
    const document = end instanceof Promise ? await end : end;
    if (document === null) return blockIds.map(() => 'lost');
    if (document instanceof XmlFragment) return blockIds.map((id) => (takeOutOfDocument(document, id) ? 'lost' : 'gone'));
    return blockIds.map((id, index) => {
      if (!editor.getBlock(id)) return 'gone';
      if (putInFallback(editor, id, fallbacks?.[index]())) return 'text';
      editor.transact(takeOut(id));
      return 'lost';
    });
  };

  let heldForPutBack = false;
  try {
    reportLost(await succeed().catch(fail));
    heldForPutBack = offerPutBack();
  } finally {
    removals.stop();
    setUploadFallbacks(editor, blockIds);
    flagUploading(editor, blockIds, false);
    if (!heldForPutBack) hold?.release();
    endTracking();
  }
}
