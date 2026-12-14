// review:unreviewed

import { docToBlocks, insertBlocks } from '@blocknote/core';
import i18n from 'i18next';
import type { Attachment } from 'sdk';
import { mediaBlockTypes } from 'shared/documents/text-from-block';
import { splitFileName, textFileTypeOf } from 'shared/file-kind';
import { generateId } from 'shared/utils/entity-id';
import { type Transaction, XmlElement, XmlFragment } from 'yjs';
import { discardAttachments } from '~/modules/attachment/helpers/persist-attachments';
import { uploadAttachmentFiles } from '~/modules/attachment/helpers/upload-file';
import type { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import {
  flagUploading,
  setUploadFallbacks,
  trackUpload,
  uploadsStore,
} from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import {
  applyChanges,
  changeWithinLimit,
  type DocumentChange,
  documentGuardKey,
  documentRoom,
  documentState,
  fileBlockRoom,
  replaceBlock,
  withinDocumentLimit,
} from '~/modules/common/blocknote/document-guard-extension';
import { excerptLength } from '~/modules/common/blocknote/helpers/pasted-text';
import { excerptOf, textFormatOf } from '~/modules/common/blocknote/helpers/text-file';
import {
  type BlockNoteMediaMode,
  type CustomBlock,
  type CustomBlockMediaTypes,
  type CustomBlockNoteEditor,
  type EditorMedia,
  type InsertedBlocks,
  isMediaBlock,
  type MediaUpload,
} from '~/modules/common/blocknote/types';
import { toaster } from '~/modules/common/toaster/toaster';

/** An editor's media in an attachment upload mode: every file it adds becomes a row. */
export interface AttachmentMedia extends EditorMedia {
  tenantId: string;
  upload: Extract<MediaUpload, { persist: unknown }>;
}

export const isAttachmentMedia = (media: EditorMedia | undefined): media is AttachmentMedia =>
  !!media?.tenantId && !!media.upload && 'persist' in media.upload;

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

/** A text format's name makes a `file` block even when the content type says otherwise (`.ts` reads as MPEG video). */
const mediaTypeOf = (name: string | undefined, mimeType: string | undefined): CustomBlockMediaTypes => {
  if (textFileTypeOf(name)) return 'file';
  if (mimeType?.startsWith('image/')) return 'image';
  if (mimeType?.startsWith('video/')) return 'video';
  if (mimeType?.startsWith('audio/')) return 'audio';
  return 'file';
};

/** By id, or in a public mode by its public-bucket key: the preview or converted variant, else the original. */
export const attachmentBlockProps = (attachment: Attachment, mediaMode: BlockNoteMediaMode): FileBlockProps => {
  const { keys, id, filename, contentType, size } = attachment;
  const publicKey = contentType.startsWith('image/') ? keys.preview || keys.converted || keys.original : keys.converted || keys.original;
  const url = mediaMode !== 'private-attachment' && attachment.publicBucket ? publicKey : id;
  return { name: filename, url, attachmentId: id, mimeType: contentType, size };
};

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

// A video the browser cannot play may never fire `loadedmetadata`; with no size it takes one tile.
const videoMetadataTimeoutMs = 5_000;

/** Frame size with rotation applied: a phone video reads as portrait. */
const measureVideoBlobSize = (blob: Blob): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    const finish = (size: { width: number; height: number } | null) => {
      clearTimeout(timer);
      // Without `load()` the element keeps the media it fetched, the file's bytes included.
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

/** Reads a media file's pixel size or a text file's first lines; a binary file under a text name gets no excerpt. */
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

const isEmptyParagraph = (block: CustomBlock) =>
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
  /** Where the files go; absent means at the cursor. */
  at?: { blockId: string; placement: 'before' | 'after' };
  /** Blocks for a failed upload, held by a stored document while uploading; undefined removes the block. */
  fallback?: (file: File) => InsertedBlocks | undefined;
}

const once = <T>(make: () => T) => {
  let made: { value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
};

/** The document to store: a waiting block holds its fallback or nothing, never a file that may not arrive. */
export const settledDocument = (editor: CustomBlockNoteEditor): CustomBlock[] => {
  const current = editor.document;
  const waiting = waitingBlocks(editor, current);
  if (waiting.length === 0) return current;
  const { fallbacks } = uploadsStore(editor).state;
  // Applied, never dispatched: the editor's own document stays as it is
  let settled = documentState(editor.prosemirrorState);
  for (const id of waiting) {
    const fallback = fallbacks.get(id)?.();
    settled = (fallback && withinDocumentLimit(settled, [replaceBlock(id, fallback)])) || applyChanges(settled, [replaceBlock(id, [])]);
  }
  return docToBlocks<typeof customSchema.blockSchema, typeof customSchema.inlineContentSchema, typeof customSchema.styleSchema>(settled.doc);
};

const waitsForUpload = (uploading: ReadonlySet<string>, block: CustomBlock) => uploading.has(block.id) && isMediaBlock(block) && !block.props.url;

const waitingBlocks = (editor: CustomBlockNoteEditor, blocks: CustomBlock[]) => {
  const { uploading } = uploadsStore(editor).state;
  const waiting: string[] = [];
  const collect = (list: CustomBlock[]) => {
    for (const block of list) {
      if (waitsForUpload(uploading, block)) waiting.push(block.id);
      collect(block.children);
    }
  };
  if (uploading.size) collect(blocks);
  return waiting;
};

/** Waiting blocks that `settledDocument` fills with pasted content, in upload order, found without a document walk. */
export const waitingFallbackIds = (editor: CustomBlockNoteEditor): string[] => {
  const { state } = uploadsStore(editor);
  if (!state.fallbacks.size) return [];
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

// Out of the history: an undo takes back the text put in, never restoring a block without its file.
const takeOut = (id: string) => outOfHistory(replaceBlock(id, []));

const putInFallback = (editor: CustomBlockNoteEditor, id: string, fallback: InsertedBlocks | undefined) =>
  !!fallback && changeWithinLimit(editor, [(tr) => void insertBlocks(tr, fallback, id, 'before'), takeOut(id)]);

/** Replaces each waiting block with its fallback, without a toast; a block with no fallback or past the limit stays. */
export const settleUploads = (editor: CustomBlockNoteEditor) => {
  const { fallbacks } = uploadsStore(editor).state;
  for (const id of waitingBlocks(editor, editor.document)) putInFallback(editor, id, fallbacks.get(id)?.());
};

// Differs from the editor binding's origin, which undo tracks: an undo never takes back a file an upload wrote in.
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

// y-prosemirror keeps a node's attributes unchanged: props set here read back like props `updateBlock` writes.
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

// Lifts the block's nested blocks a level up, matching `replaceBlock` in an open editor.
const takeOutOfDocument = (fragment: XmlFragment, blockId: string) => {
  const container = blockContainerOf(fragment, blockId);
  const group = container?.parent;
  if (!container || !(group instanceof XmlElement)) return false;
  const nested = container.toArray().find((child): child is XmlElement => isElement(child) && child.nodeName === 'blockGroup');
  const lifted = (nested?.toArray() ?? []).filter(isElement).map((child) => child.clone());
  const holder = group.parent;
  fragment.doc?.transact(() => {
    // The editor drops an empty group: a nested group goes with its last block; the top group gets an empty line.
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

// A file put back goes after the last block: nothing a colleague wrote meanwhile moves.
const appendFileBlocks = (fragment: XmlFragment, files: FileBlockProps[]) => {
  const group = fragment.get(0);
  if (!(group instanceof XmlElement)) return false;
  const blocks = files.map((props) => {
    const content = new XmlElement(mediaTypeOf(props.name, props.mimeType));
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

// A colleague who saw no claim may remove an uploading block; only such a remote removal is reported at the end.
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

// Only `lost` and `removed` get a toast: a `gone` block was removed in this tab, or its failed create showed an error.
type BlockEnd = 'filled' | 'text' | 'gone' | 'removed' | 'lost';

/** Adds a block per file at once and fills them in from one upload, outside the history: one undo takes a block out. */
export async function insertFiles(
  editor: CustomBlockNoteEditor,
  files: File[],
  media: AttachmentMedia,
  { at, fallback }: InsertFilesOptions = {},
): Promise<void> {
  // The guard lets through the excerpt, address and ids the upload writes later: their room is reserved now.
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
  // A caret at a block's start puts the files before it: after an earlier paste of files, the caret sits there.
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

  const uploads = () => uploadsStore(editor).state;
  const hold = uploads().holdDocument(blockIds);
  const removals = watchRemovals(hold?.fragmentNow() ?? null, blockIds);
  const endTracking = trackUpload();
  const removedFiles: { attachment: Attachment; props: FileBlockProps }[] = [];

  const fillIn = (props: Partial<FileBlockProps>[]) =>
    editor.transact((tr) => {
      // The room was reserved when the block went in.
      tr.setMeta('addToHistory', false).setMeta(documentGuardKey, 'measured');
      return props.map((blockProps, index): BlockEnd => {
        const block = editor.getBlock(blockIds[index]);
        if (block) editor.updateBlock(block, { props: blockProps });
        return block ? 'filled' : 'gone';
      });
    });

  // After unmount the end goes to the held document; null when no write reaches a server, undefined when standalone.
  const endDocument = () => {
    if (hold && !hold.saves()) return null;
    if (!uploads().unmounted) return 'editor';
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
    const open = uploads().unmounted && !hold.deleted() && media.upload.openEntity;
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
    // A failed create shows its own error: its blocks end like a failed upload's, with no second toast.
    const created = await Promise.resolve(media.upload.persist(attachments)).then(
      () => true,
      () => false,
    );
    if (!created) return (await endWithoutFiles()).map((end) => (end === 'lost' ? 'gone' : end));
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
    if (unused.length) discardAttachments(unused, media);
    return ends;
  };

  // The hold and the rows of blocks another client removed stay until the toast closes, for Put back to use.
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
        if (!wrote) discardAttachments(rows, media);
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

  const fail = (error: unknown) => {
    console.error('Upload error:', error);
    return endWithoutFiles();
  };

  const endWithoutFiles = async (): Promise<BlockEnd[]> => {
    // The fallbacks go in for real below: a stored document must not hold the fallbacks twice.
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
