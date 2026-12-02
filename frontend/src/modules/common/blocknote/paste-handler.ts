import { type BlockNoteEditorOptions, blockToNode, normalizeOfficeHTML } from '@blocknote/core';
import i18n from 'i18next';
import { Fragment, Slice } from 'prosemirror-model';
import type { Selection } from 'prosemirror-state';
import { maxFilesPerUpload } from 'shared/utils/upload-visibility';
import { attachmentAtAddress } from '~/modules/attachment/helpers/attachment-at-address';
import type { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { type AttachmentMedia, insertFiles } from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import { documentRoom, fileBlockRoom } from '~/modules/common/blocknote/document-guard-extension';
import { mediaLine, pictureTaker, readPastedBlobs } from '~/modules/common/blocknote/helpers/pasted-media';
import { classifyPaste, countRenderedLines, unixLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { repairTables } from '~/modules/common/blocknote/helpers/table-repair';
import {
  blocksForPaste,
  blocksForText,
  codeBlockHtml,
  formattedTextFile,
  type InsertedBlocks,
  type InsertedContent,
  markdownBlocks,
  pastedFile,
  plainBlocks,
  withinPutInLimits,
} from '~/modules/common/blocknote/helpers/text-file';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { toaster } from '~/modules/common/toaster/toaster';

type EditorOptions = BlockNoteEditorOptions<
  typeof customSchema.blockSchema,
  typeof customSchema.inlineContentSchema,
  typeof customSchema.styleSchema
>;

export type PasteContext = Parameters<NonNullable<EditorOptions['pasteHandler']>>[0];

// Pasted text in code is the code, as BlockNote's default paste decides.
const inCode = (editor: CustomBlockNoteEditor) =>
  editor.transact((tr) => !!tr.selection.$from.parent.type.spec.code && !!tr.selection.$to.parent.type.spec.code);

const addedLines = (editor: CustomBlockNoteEditor, content: InsertedContent, max: number) => {
  // As listed: BlockNote builds the rows a merged cell covers, and throws on some of them inline
  if (content.type === 'table') return content.listedRows;
  const { block } = editor.getTextCursorPosition();
  const blockElement = editor.domElement?.querySelector<HTMLElement>(`[data-id="${block.id}"] .bn-block-content`);
  // Formatted text without a plain-text form counts a line per block element
  if (content.type === 'html' && !content.text) return (content.html.match(/<(p|li|h[1-6]|tr|div|br|pre)\b/gi)?.length ?? 0) + 1;
  return countRenderedLines(content.text, blockElement, max);
};

const startsOutsideHeadTable = ({ $head, anchor }: Selection) => {
  for (let depth = $head.depth; depth > 0; depth -= 1)
    if ($head.node(depth).type.spec.tableRole === 'table') return anchor < $head.before(depth) || anchor > $head.after(depth);
  return false;
};

// ProseMirror's paste minus HTML: its parse reshapes lists, and an export builds pasted media in the page, which fetches them
const pasteBlocks = (editor: CustomBlockNoteEditor, blocks: InsertedBlocks, event: PasteContext['event']) => {
  const view = editor.prosemirrorView;
  if (!view) return;
  const fragment = Fragment.from(blocks.map((block) => blockToNode(block, view.state.schema)));
  // Text joins the text around the caret; a table or a code block stays whole, as in a paste of their HTML
  const openDepth = (side: 'firstChild' | 'lastChild') => {
    let depth = 0;
    for (let node = fragment[side]; node && !node.isLeaf && !node.type.spec.isolating && !node.type.spec.code; node = node[side]) depth += 1;
    return depth;
  };
  const oneTable = fragment.childCount === 1 && fragment.firstChild?.firstChild?.type.spec.tableRole === 'table';
  // prosemirror-tables takes an open table for cells to fill from the selection's head alone; from outside that table it goes in closed
  let slice =
    oneTable && startsOutsideHeadTable(view.state.selection)
      ? new Slice(fragment, 0, 0)
      : new Slice(fragment, openDepth('firstChild'), openDepth('lastChild'));
  view.someProp('transformPasted', (transform) => {
    slice = transform(slice, view, false);
  });
  if (view.someProp('handlePaste', (handle) => handle(view, event, slice))) return;
  // No `uiEvent` meta, which ProseMirror's own paste sets: it runs Tiptap's paste rules over text the Markdown parse already read
  view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true));
};

const pasteInline = (
  editor: CustomBlockNoteEditor,
  content: InsertedContent,
  defaultPasteHandler: PasteContext['defaultPasteHandler'],
  event: PasteContext['event'],
) => {
  switch (content.type) {
    case 'code':
      // Not BlockNote's `pasteHTML`: its round trip through the rendered blocks keeps no language without a grammar
      editor.prosemirrorView?.pasteHTML(codeBlockHtml(content.text, content.language));
      return true;
    case 'markdown':
      pasteBlocks(editor, markdownBlocks(editor, content.text), event);
      return true;
    case 'table':
    case 'html': {
      const html = normalizeOfficeHTML(content.html);
      const repaired = repairTables(html);
      // BlockNote's default pastes the plain text as Markdown once it holds a mark as loose as `2*3*4` or `a_b_c`, and
      // a clipboard's own Markdown before its HTML
      if (repaired === html || event.clipboardData?.types.includes('text/markdown'))
        return defaultPasteHandler({ prioritizeMarkdownOverHTML: false });
      editor.pasteHTML(repaired);
      return true;
    }
    case 'text':
      // One line goes in as BlockNote reads it, its Markdown marks included; more lines go in as they are, a paragraph each.
      return content.text.trim().includes('\n')
        ? defaultPasteHandler({ prioritizeMarkdownOverHTML: false, plainTextAsMarkdown: false })
        : defaultPasteHandler();
  }
};

const pasteFormattedAsFiles = (editor: CustomBlockNoteEditor, html: string, media: AttachmentMedia, read: ReadonlyMap<string, Blob | undefined>) => {
  const take = pictureTaker(maxFilesPerUpload - 1, read);
  const pictures: File[] = [];
  const bringIn = (block: InsertedBlocks[number]) => {
    const picture = take(block)?.file;
    if (picture instanceof File) pictures.push(picture);
    return picture instanceof File ? [] : undefined;
  };
  const attachmentAt = (url: string) => attachmentAtAddress(url, media.organizationId);
  const { file, format, text } = formattedTextFile(editor, html, { organizationId: media.organizationId, bringIn, attachmentAt });
  // A failed upload puts in what the file reads back as, measured on it; a picture after it as its name
  const fallback = (made: File) =>
    made === file ? blocksForText(editor, format, text, media) : [mediaLine({ type: 'image', props: { name: made.name } })];
  void insertFiles(editor, [file, ...pictures], media, { fallback });
};

const pasteAsFiles = (editor: CustomBlockNoteEditor, content: InsertedContent, media: AttachmentMedia) => {
  if (content.type !== 'html') {
    const source = content.type === 'table' ? content.html : content.text;
    return void insertFiles(editor, [pastedFile(content)], media, {
      fallback: () => withinPutInLimits(source, () => blocksForPaste(editor, content, media)),
    });
  }
  // The file names a `blob:` picture as not copied where it cannot be read: it is written once they all are
  const reading = readPastedBlobs(content.html);
  if (!reading) return pasteFormattedAsFiles(editor, content.html, media, new Map());
  void reading.then((read) => pasteFormattedAsFiles(editor, content.html, media, read)).catch((error) => console.error('Paste failed:', error));
};

// A paste the editor could not build goes in as `plainBlocks` of it, with a toast that says so
const pastePlain = (editor: CustomBlockNoteEditor, event: PasteContext['event'], media: AttachmentMedia | undefined, maxLines: number) => {
  try {
    const data = event.clipboardData;
    const pasted = data && classifyPaste(data);
    if (!data || !pasted) return true;
    const content: InsertedContent = pasted.type === 'table' ? pasted : { type: 'text', text: unixLines(data.getData('text/plain')) };
    if (content.type === 'text' && !content.text.trim()) toaster.warning(i18n.t('c:paste_failed'));
    else if (content.type === 'text' && media && addedLines(editor, content, maxLines) > maxLines) {
      pasteAsFiles(editor, content, media);
      toaster.warning(i18n.t('c:pasted_as_plain_text_file'));
    } else {
      pasteBlocks(editor, plainBlocks(content), event);
      toaster.warning(i18n.t(content.type === 'table' ? 'c:pasted_table_without_merges' : 'c:pasted_as_plain_text'));
    }
  } catch (error) {
    console.error('Plain paste failed:', error);
  }
  return true;
};

/**
 * The editor's paste (BlockNote's `pasteHandler`): up to `maxLines` lines go in as blocks of their kind, more as one
 * file of its own type where `media` keeps attachment rows, whose blocks go in after all within `putInLimits` if its
 * upload fails. A throw puts in the paste without what failed (`pastePlain`), the browser's paste being prevented
 * already, only while the document is unchanged: after a change it would paste twice.
 */
export const pasteByKind = ({ event, editor, defaultPasteHandler }: PasteContext, media: AttachmentMedia | undefined, maxLines: number) => {
  const before = editor.prosemirrorState.doc;
  try {
    const data = event.clipboardData;
    if (!data || inCode(editor)) return defaultPasteHandler();
    const content = classifyPaste(data);
    if (content.type === 'internal' || content.type === 'none') return defaultPasteHandler();

    // Text past the room left goes in as a file where one fits: inline, the document guard refuses it. `insertFiles` checks the real file's room again
    const room = documentRoom(editor);
    const text = content.type === 'table' ? content.rows.flat().join('') : content.text;
    const pastLimits = text.replace(/\s+/g, '').length > room || addedLines(editor, content, maxLines) > maxLines;
    if (media && pastLimits && fileBlockRoom(new File([], 'pasted.txt', { type: 'text/plain' })) <= room) {
      pasteAsFiles(editor, content, media);
      return true;
    }
    return pasteInline(editor, content, defaultPasteHandler, event);
  } catch (error) {
    console.error('Paste failed:', error);
    return editor.prosemirrorState.doc === before ? pastePlain(editor, event, media, maxLines) : true;
  }
};
