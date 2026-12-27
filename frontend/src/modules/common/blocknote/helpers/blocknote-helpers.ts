// review:unreviewed

import { BlockNoteEditor } from '@blocknote/core';
import { parseMediaRef } from 'shared/documents/media-ref';
import { parseBlocks } from 'shared/documents/text-from-block';
import { getPublicFileUrl } from '~/modules/attachment/file-url';
import { editorBlockNoteSchema } from '~/modules/common/blocknote/blocknote-schema';
import { checklistExtension } from '~/modules/common/blocknote/custom-elements/checklist/checklist-extension';
import { type CustomBlock, type CustomBlockMediaTypes, type CustomBlockNoteEditor, isMediaBlock } from '~/modules/common/blocknote/types';

// One shared headless editor: `BlockNoteEditor.create()` is too expensive per call.
let headlessEditor: CustomBlockNoteEditor | null = null;
export const getHeadlessEditor = () => {
  if (!headlessEditor)
    headlessEditor = BlockNoteEditor.create({ schema: editorBlockNoteSchema, _headless: true, extensions: [checklistExtension()] });
  return headlessEditor;
};

/** `includeWrapped` also matches media inside the target and file blocks without a preview. A link's tile is no media: its click opens the page. */
export const findClickedMediaBlockId = (target: EventTarget, { includeWrapped = false } = {}): string | null => {
  if (!(target instanceof Element) || target.closest('[data-link-card]')) return null;
  const media =
    target.closest('img, video, audio, .bn-file-tile-face') ??
    (includeWrapped ? (target.querySelector('img, video, audio') ?? target.closest('.bn-file-block-content-wrapper')) : null);
  return media?.closest('[data-id]')?.getAttribute('data-id') ?? null;
};

/** The stored blocks, or undefined for an empty or unparsable string: BlockNote's `initialContent` takes no null. */
export const getParsedContent = (strBlocks: string | null | undefined) => (parseBlocks(strBlocks) as CustomBlock[] | null) ?? undefined;

export const blocksToHTML = (strBlocks: string) => getHeadlessEditor().blocksToHTMLLossy(getParsedContent(strBlocks) ?? []);

type ExportBlock = typeof editorBlockNoteSchema.PartialBlock;

/** A link that opens a document's file by its attachment id, or null to write its name alone. */
export type ExportFileLink = (attachmentId: string) => string | null;

interface ExportOptions {
  /** The document's organization: a storage key under it is a public file, written as its URL. */
  organizationId?: string;
  fileLink?: ExportFileLink;
}

/** An image shows only from a URL serving its bytes; the caption gets its own line, which Markdown keeps. */
const mediaForExport = (block: Extract<CustomBlock, { type: CustomBlockMediaTypes }>, options: ExportOptions): ExportBlock[] => {
  const { organizationId, fileLink } = options;
  const ref = parseMediaRef(block.props.url, { organizationId });
  const fileUrl = ref.kind === 'asset' ? ref.url : ref.kind === 'orgKey' ? getPublicFileUrl(ref.key) : null;
  const url = fileUrl ?? (ref.kind === 'attachment' ? fileLink?.(ref.id) : null) ?? '';
  const caption = block.props.caption;
  const children = block.children.flatMap((child) => blockForExport(child, options));
  return [
    block.type === 'image' && fileUrl
      ? { ...block, props: { ...block.props, url, caption: '' }, children }
      : // A file block writes the link alone, whatever the file is
        { ...block, type: 'file', props: { ...block.props, url, caption: '' }, children },
    ...(caption ? [{ type: 'paragraph', content: [{ type: 'text', text: caption, styles: { italic: true } }] } satisfies ExportBlock] : []),
  ];
};

const blockForExport = (block: CustomBlock, options: ExportOptions): ExportBlock[] => {
  if (isMediaBlock(block)) return mediaForExport(block, options);
  const children = block.children.flatMap((child) => blockForExport(child, options));
  // BlockNote's own checklist item, which Markdown writes as `- [x]` and HTML as a checkbox in a list
  if (block.type === 'checklistItem') return [{ type: 'checkListItem', props: { checked: block.props.checked }, content: block.content, children }];
  if (block.type === 'blockTable') {
    const rows = block.content.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => ({ ...cell, content: cell.content.flatMap((child) => blockForExport(child, options)) })),
    }));
    // A Markdown table needs a header row: the first row becomes the header
    return [{ ...block, content: { ...block.content, headerRows: block.content.headerRows || 1, rows }, children }];
  }
  return [{ ...block, children }];
};

/** Converts blocks for a copy to other apps, keeping todos, files, captions and table headers. */
export const blocksForExport = (blocks: CustomBlock[], options: ExportOptions = {}): ExportBlock[] =>
  blocks.flatMap((block) => blockForExport(block, options));

/** Writes both HTML (for rich text targets) and Markdown (so code blocks survive in plain-text targets). */
export const writeBlocksToClipboard = async (blocks: ExportBlock[]): Promise<boolean> => {
  try {
    const editor = getHeadlessEditor();
    const html = new Blob([editor.blocksToHTMLLossy(blocks)], { type: 'text/html' });
    const markdown = new Blob([editor.blocksToMarkdownLossy(blocks)], { type: 'text/plain' });
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': html, 'text/plain': markdown })]);
    return true;
  } catch {
    return false;
  }
};
