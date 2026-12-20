// review:unreviewed

import i18n from 'i18next';
import type { Attachment } from 'sdk';
import type { MediaLook } from 'shared/documents/blocknote-schema-configs';
import { splitFileName } from 'shared/file-kind';
import { generateId } from 'shared/utils/entity-id';
import type { XmlFragment } from 'yjs';
import { holdUnload } from '~/hooks/use-before-unload';
import { discardAttachments } from '~/modules/attachment/helpers/persist-attachments';
import { uploadAttachmentFiles } from '~/modules/attachment/helpers/upload-file';
import { fileGroupStore } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { documentGuardKey, documentRoom, fileBlockRoom } from '~/modules/common/blocknote/document-guard-extension';
import type { CustomBlockNoteEditor, InsertedBlocks } from '~/modules/common/blocknote/types';
import {
  type AttachmentMedia,
  attachmentBlockProps,
  type FileBlockProps,
  fileBlock,
  isEmptyParagraph,
  placeCaretAfter,
} from '~/modules/common/blocknote/uploads/file-blocks';
import { readFileFacts } from '~/modules/common/blocknote/uploads/file-facts';
import { appendFileBlocks, takeOutOfDocument, watchRemovals, writeBlockProps } from '~/modules/common/blocknote/uploads/held-document';
import { flagUploading, setUploadFallbacks, uploadsStore } from '~/modules/common/blocknote/uploads/media-uploads-extension';
import { putInFallback, takeOut } from '~/modules/common/blocknote/uploads/settled-document';
import { toaster } from '~/modules/common/toaster/toaster';
import type { DocumentHold } from '~/modules/common/yjs/document-hold';

interface InsertFilesOptions {
  /** Where the files go: before or after a block, or in place of one block per file; absent means at the cursor. */
  at?: { blockId: string; placement: 'before' | 'after' } | { replaces: string[] };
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

// Only `lost` and `removed` get a toast: a `gone` block was removed in this tab, or its failed create showed an error.
type BlockEnd = 'filled' | 'text' | 'gone' | 'removed' | 'lost';

/** One call's upload; its block ids are in file order. */
interface UploadRun {
  editor: CustomBlockNoteEditor;
  files: File[];
  media: AttachmentMedia;
  blockIds: string[];
  /** Keeps the stored document after unmount; null without one. */
  hold: DocumentHold | null;
  removals: ReturnType<typeof watchRemovals>;
  /** Per file, when the caller gave a fallback. */
  fallbacks?: (() => InsertedBlocks | undefined)[];
  /** Files whose blocks another client removed, with their rows, for Put back. */
  removedFiles: { attachment: Attachment; props: FileBlockProps }[];
}

// `closed` is a standalone editor that unmounted: no stored document holds its blocks.
type EndTarget = { in: 'editor' } | { in: 'fragment'; fragment: XmlFragment } | { in: 'nowhere' } | { in: 'closed' };

/** How many files from the start fit the document; warns when some or all do not. */
const filesThatFit = (editor: CustomBlockNoteEditor, files: File[]) => {
  // The guard lets through the excerpt, address and ids the upload writes later: their room is reserved now.
  let room = documentRoom(editor);
  let fitting = 0;
  for (const file of files) {
    room -= fileBlockRoom(file);
    if (room < 0) break;
    fitting += 1;
  }
  if (fitting === 0) toaster.warning(i18n.t('c:paste_too_large'), { description: i18n.t('c:paste_too_large.text') });
  else if (fitting < files.length) toaster.warning(i18n.t('c:files_left_out.text', { count: files.length - fitting }));
  return fitting;
};

const insertAtCursor = (editor: CustomBlockNoteEditor, placeholders: { id: string }[]) => {
  const anchor = editor.getTextCursorPosition().block;
  if (isEmptyParagraph(anchor)) return void editor.replaceBlocks([anchor], placeholders);
  // A caret at a block's start puts the files before it: after an earlier paste of files, the caret sits there.
  const atBlockStart = editor.transact((tr) => tr.selection.empty && tr.selection.$from.parentOffset === 0);
  editor.insertBlocks(placeholders, anchor, atBlockStart ? 'before' : 'after');
};

/** Several files are tiles, and so is a file dropped on a tile; one picture or video shows in the text, as each picture of pasted content does. */
const lookOf = (editor: CustomBlockNoteEditor, files: File[], at: InsertFilesOptions['at']): MediaLook => {
  if (at && 'replaces' in at) return 'inline';
  if (files.length > 1) return 'tile';
  const layout = at && fileGroupStore(editor).state.members.get(at.blockId);
  return layout === 'tile' || layout === 'lone' ? 'tile' : 'inline';
};

/** Puts in a block per file, flagged with its fallback, and holds the stored document for the upload's end. */
const placeUploadBlocks = (editor: CustomBlockNoteEditor, files: File[], media: AttachmentMedia, { at, fallback }: InsertFilesOptions): UploadRun => {
  const look = lookOf(editor, files, at);
  const placeholders = files.map((file) => ({
    // Other editors read from this UUID v7 when the upload began (`uploadStartOf`)
    id: generateId(),
    ...fileBlock({ name: file.name, mimeType: file.type, size: file.size }, look),
  }));
  const blockIds = placeholders.map(({ id }) => id);
  // Flagged before they go in: the first write of the document already holds their fallbacks (`settledDocument`)
  const fallbacks = fallback && files.map((file) => once(() => fallback(file)));
  if (fallbacks) setUploadFallbacks(editor, blockIds, (index) => fallbacks[index]);
  flagUploading(editor, blockIds, true);
  try {
    if (!at) insertAtCursor(editor, placeholders);
    else if ('replaces' in at) {
      editor.transact(() => {
        for (const [index, block] of placeholders.entries()) editor.replaceBlocks([at.replaces[index]], [block]);
      });
    } else editor.insertBlocks(placeholders, editor.getBlock(at.blockId) ?? editor.getTextCursorPosition().block, at.placement);
  } catch (error) {
    setUploadFallbacks(editor, blockIds);
    flagUploading(editor, blockIds, false);
    throw error;
  }
  if (!at) placeCaretAfter(editor, blockIds[blockIds.length - 1]);
  const hold = uploadsStore(editor).state.holdDocument(blockIds);
  const removals = watchRemovals(hold?.fragmentNow() ?? null, blockIds);
  return { editor, files, media, blockIds, hold, removals, fallbacks, removedFiles: [] };
};

/** Where an upload ends: in the editor while it is mounted, after unmount in the held document. */
const endTarget = async ({ editor, hold }: UploadRun): Promise<EndTarget> => {
  if (hold && !hold.saves()) return { in: 'nowhere' };
  if (!uploadsStore(editor).state.unmounted) return { in: 'editor' };
  if (!hold) return { in: 'closed' };
  const fragment = await hold.fragment();
  return fragment ? { in: 'fragment', fragment } : { in: 'nowhere' };
};

const fillIn = ({ editor, blockIds }: UploadRun, props: Partial<FileBlockProps>[]) =>
  editor.transact((tr) => {
    // The room was reserved when the block went in.
    tr.setMeta('addToHistory', false).setMeta(documentGuardKey, 'measured');
    return props.map((blockProps, index): BlockEnd => {
      const block = editor.getBlock(blockIds[index]);
      if (block) editor.updateBlock(block, { props: blockProps });
      return block ? 'filled' : 'gone';
    });
  });

/** Ends the blocks without their files: each takes its fallback, or leaves the document. */
const endWithoutFiles = async (run: UploadRun): Promise<BlockEnd[]> => {
  const { editor, blockIds, fallbacks } = run;
  const target = await endTarget(run);
  // The fallbacks go in for real below: a stored document must not hold the fallbacks twice.
  setUploadFallbacks(editor, blockIds);
  if (target.in === 'nowhere') return blockIds.map(() => 'lost');
  if (target.in === 'fragment') return blockIds.map((id) => (takeOutOfDocument(target.fragment, id) ? 'lost' : 'gone'));
  return blockIds.map((id, index) => {
    if (!editor.getBlock(id)) return 'gone';
    if (putInFallback(editor, id, fallbacks?.[index]())) return 'text';
    editor.transact(takeOut(id));
    return 'lost';
  });
};

/** Uploads the files, creates their rows and writes each block's file where the upload ends. */
const uploadInto = async (run: UploadRun): Promise<BlockEnd[]> => {
  const { files, media, blockIds, removals } = run;
  const facts = Promise.all(files.map((file) => readFileFacts(file, file.type, file.name)));
  void facts
    .then((read) => {
      if (read.some((fact) => Object.keys(fact).length > 0)) fillIn(run, read);
    })
    .catch(() => {});

  const [uploaded, read] = await Promise.all([uploadAttachmentFiles(files, media.organizationId), facts]);
  // The upload stores a slug of each name; the row and the block keep the name the file came with.
  const attachments = uploaded.map((attachment, index) => ({ ...attachment, name: splitFileName(files[index].name).base || attachment.name }));
  // A failed create shows its own error: its blocks end like a failed upload's, with no second toast.
  const created = await Promise.resolve(media.upload.persist(attachments)).then(
    () => true,
    () => false,
  );
  if (!created) return (await endWithoutFiles(run)).map((end) => (end === 'lost' ? 'gone' : end));

  const props = attachments.map((attachment, index) => {
    const { name: _slug, ...blockProps } = attachmentBlockProps(attachment, media.upload.mediaMode);
    return { ...blockProps, ...read[index] };
  });
  const target = await endTarget(run);
  const written =
    target.in === 'editor'
      ? fillIn(run, props)
      : props.map((blockProps, index): BlockEnd => {
          if (target.in === 'nowhere') return 'lost';
          return target.in === 'fragment' && writeBlockProps(target.fragment, blockIds[index], blockProps) ? 'filled' : 'gone';
        });
  const ends = written.map((end, index): BlockEnd => {
    if (end !== 'gone' || !removals.removed.has(blockIds[index])) return end;
    run.removedFiles.push({ attachment: attachments[index], props: { name: files[index].name, ...props[index] } });
    return 'removed';
  });
  const unused = attachments.filter((_, index) => ends[index] !== 'filled' && ends[index] !== 'removed');
  if (unused.length) discardAttachments(unused, media);
  return ends;
};

const reportLost = ({ editor, files, media, hold }: UploadRun, ends: BlockEnd[]) => {
  const lost = files.filter((_, index) => ends[index] === 'lost');
  if (lost.length === 0) return;
  if (!hold) return void toaster.error(i18n.t('c:upload_failed'));
  const name = hold.label();
  const text =
    lost.length === 1
      ? i18n.t('c:upload_lost.text', { file: lost[0].name, name })
      : i18n.t('c:upload_lost_counted.text', { count: lost.length, name });
  const open = uploadsStore(editor).state.unmounted && !hold.deleted() && media.upload.openEntity;
  toaster.error(text, open ? { actionProps: { children: i18n.t('c:open'), onClick: open } } : undefined);
};

/** The hold and the rows of blocks another client removed stay until the toast closes, for Put back to use. */
const offerPutBack = ({ media, hold, removedFiles }: UploadRun) => {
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

/** Adds a block per file at once and fills them in from one upload, outside the history: one undo takes a block out. */
export async function insertFiles(editor: CustomBlockNoteEditor, files: File[], media: AttachmentMedia, options: InsertFilesOptions = {}) {
  const fitting = filesThatFit(editor, files);
  if (fitting === 0) return;
  const run = placeUploadBlocks(editor, files.slice(0, fitting), media, options);
  const releaseUnload = holdUnload();
  let heldForPutBack = false;
  try {
    const ends = await uploadInto(run).catch((error: unknown) => {
      console.error('Upload error:', error);
      return endWithoutFiles(run);
    });
    reportLost(run, ends);
    heldForPutBack = offerPutBack(run);
  } finally {
    run.removals.stop();
    setUploadFallbacks(editor, run.blockIds);
    flagUploading(editor, run.blockIds, false);
    if (!heldForPutBack) run.hold?.release();
    releaseUnload();
  }
}
