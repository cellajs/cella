// review:unreviewed

import { blockToNode, markdownToHTML, normalizeOfficeHTML } from '@blocknote/core';
import i18n from 'i18next';
import type { MediaRefContext } from 'shared/documents/media-ref';
import { mediaBlockTypes } from 'shared/documents/text-from-block';
import { textFileTypeOf } from 'shared/file-kind';
import { unhandled } from 'shared/utils/unhandled';
import { changeWithinLimit, replaceBlock } from '~/modules/common/blocknote/document-guard-extension';
import { codeBlockLanguage, languageExtension } from '~/modules/common/blocknote/helpers/code-language';
import { fromCsv, toCsv } from '~/modules/common/blocknote/helpers/csv';
import { mediaAsLines, type PastedMediaOptions } from '~/modules/common/blocknote/helpers/pasted-media';
import { classifyText, fileBaseName, type InsertedContent, unixLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { withMappedCells } from '~/modules/common/blocknote/helpers/table-cells';
import { repairTables } from '~/modules/common/blocknote/helpers/table-repair';
import { escapeHtml, formattedTextHeader, type TextFormat, withoutBom } from '~/modules/common/blocknote/helpers/text-file';
import type { CustomBlockNoteEditor, InsertedBlock, InsertedBlocks } from '~/modules/common/blocknote/types';

const codeText = (text: string) => {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === '\n') start += 1;
  while (end > start && text[end - 1] === '\n') end -= 1;
  return text.slice(start, end);
};

const nameScanChars = 2000;

// Without Markdown's marks: link targets, emphasis, code ticks and closing hashes.
const headingText = (line: string) =>
  line
    .slice(0, 300)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(^|\s)[*_]+|[*_]+(?=\s|$)/g, '$1')
    .replace(/(^|\s)#+\s*$/, '')
    .trim();

const firstMarkdownHeading = (text: string) => {
  const lines = text.slice(0, nameScanChars).split('\n');
  for (const [index, line] of lines.entries()) {
    const atx = /^ {0,3}#{1,6}[ \t]+/.exec(line);
    if (atx) return headingText(line.slice(atx[0].length));
    if (index > 0 && /^ {0,3}(=+|-+)[ \t]*$/.test(line) && lines[index - 1].trim()) return headingText(lines[index - 1]);
  }
  return undefined;
};

// The first line that holds words, without the mark of a list, a task or a quote; a code fence holds no content
const firstWords = (text: string) =>
  text
    .slice(0, nameScanChars)
    .split('\n')
    .find((line) => /[\p{L}\p{N}]/u.test(line) && !/^\s*(```|~~~)/.test(line))
    ?.replace(/^\s*(?:(?:[-*+>]|\d+[.)])\s+)*(?:\[[ xX]\]\s+)?/, '');

const firstHtmlTitle = (text: string) => {
  const title = /<(title|h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/i.exec(text.slice(0, nameScanChars))?.[2];
  // An inert document drops the tags and decodes entities such as `&amp;`
  return title === undefined ? undefined : (new DOMParser().parseFromString(title, 'text/html').body.textContent ?? undefined);
};

const firstDeclaredName = (text: string) =>
  /^[ \t]*(?:export[ \t]+)?(?:default[ \t]+)?(?:declare[ \t]+)?(?:pub[ \t]+)?(?:abstract[ \t]+)?(?:async[ \t]+)?(?:function\*?|class|interface|type|enum|const|let|var|def|func|fn|struct)[ \t]+([A-Za-z_$][\w$]*)/m.exec(
    text.slice(0, nameScanChars),
  )?.[1];

/** File name without extension, from code's first declared name, Markdown's first heading or the first line of any other text. */
export const nameFromContent = (content: { type: InsertedContent['type']; text: string; language?: string }): string | undefined => {
  if (content.type === 'markdown') return fileBaseName(firstMarkdownHeading(content.text) || headingText(firstWords(content.text) ?? ''));
  if (content.type === 'text') return fileBaseName(firstWords(content.text));
  if (content.type !== 'code' || content.language === 'json' || content.language === 'jsonc') return undefined;
  return fileBaseName(content.language === 'html' ? firstHtmlTitle(content.text) : firstDeclaredName(content.text));
};

const textFile = (content: string, name: string, extension: string) =>
  new File([content], `${name}.${extension}`, { type: textFileTypeOf(`file.${extension}`) ?? 'text/plain' });

const withoutIds = (blocks: { id?: string; children?: unknown }[]): unknown[] =>
  blocks.map(({ id: _id, children, ...block }) => ({ ...block, children: Array.isArray(children) ? withoutIds(children) : [] }));

const readsBack = (blocks: InsertedBlocks, read: () => InsertedBlocks) => {
  try {
    return JSON.stringify(withoutIds(blocks)) === JSON.stringify(withoutIds(read()));
  } catch {
    return false;
  }
};

// One top-level element per line: a person reading the file finds the blocks
const htmlLines = (html: string) => {
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  return [...body.children].map((element) => element.outerHTML).join('\n');
};

// BlockNote throws on some tables as their HTML writes them, and lays others out unlike a browser
const htmlBlocks = (editor: CustomBlockNoteEditor, html: string): InsertedBlocks => editor.tryParseHTMLToBlocks(repairTables(html));

// Moves a block back into its list item: BlockNote's lossy HTML writes it after the list, marked with its depth
const nestedLossyHtml = (html: string) => {
  if (!html.includes('data-nesting-level')) return html;
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  const levelOf = (element: Element | null, fallback = 0) => Number(element?.getAttribute('data-nesting-level') ?? fallback);
  // The last list item seen at each depth
  const items: Element[] = [];
  for (const element of [...body.children]) {
    const isList = element.matches('ul, ol');
    const level = levelOf(isList ? element.querySelector(':scope > li') : element);
    const parent = level > 0 ? items[level - 1] : undefined;
    if (parent) {
      element.removeAttribute('data-nesting-level');
      parent.append(element);
    }
    items.length = Math.min(items.length, level);
    for (const item of isList ? element.querySelectorAll('li') : []) {
      const depth = levelOf(item, level);
      items[depth] = item;
      items.length = depth + 1;
    }
  }
  return body.innerHTML;
};

const mediaContentTypes = [...mediaBlockTypes].map((type) => `[data-content-type="${type}"]`).join(', ');

// Strips the editor's controls, ids and classes from BlockNote's full HTML, which keeps a paragraph's nested blocks
const plainFullHtml = (html: string) => {
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  for (const control of body.querySelectorAll('button, svg')) control.remove();
  // A media block reads back from its own attributes alone
  for (const media of body.querySelectorAll(mediaContentTypes)) media.replaceChildren();
  for (const element of body.querySelectorAll('*')) {
    // The parse reads a block's text from this class
    const inline = /\bbn-inline-content\b/.test(element.className);
    for (const name of element.getAttributeNames())
      if (!/^(data-(?!id$|node-view-wrapper$)[\w-]+|href|colspan|rowspan|type|checked|start)$/.test(name)) element.removeAttribute(name);
    if (inline) element.className = 'bn-inline-content';
  }
  return body.innerHTML;
};

/** The file a long formatted paste becomes: Markdown when it reads back as the same blocks, else BlockNote's HTML. */
export const formattedTextFile = (editor: CustomBlockNoteEditor, html: string, media: PastedMediaOptions) => {
  // Media as lines keep BlockNote's exports from building them in the page
  const blocks = mediaAsLines(htmlBlocks(editor, normalizeOfficeHTML(html)), media);
  const markdown = editor.blocksToMarkdownLossy(blocks);
  const name = nameFromContent({ type: 'markdown', text: markdown }) ?? i18n.t('c:pasted_text');
  if (readsBack(blocks, () => editor.tryParseMarkdownToBlocks(markdown)))
    return { file: textFile(markdown, name, 'md'), format: { type: 'markdown' } as const, text: markdown };
  // Markdown loses an underline, a blank line, a colour, a literal `2*3*4`
  const lossy = htmlLines(nestedLossyHtml(editor.blocksToHTMLLossy(blocks)));
  const full = () => {
    const html = editor.blocksToFullHTML(blocks);
    const plain = plainFullHtml(html);
    return readsBack(blocks, () => htmlBlocks(editor, plain)) ? plain : html;
  };
  const text = `${formattedTextHeader}\n${readsBack(blocks, () => htmlBlocks(editor, lossy)) ? lossy : full()}\n`;
  return { file: textFile(text, name, 'html'), format: { type: 'formatted' } as const, text };
};

/** Pasted content as one file of its own type, named from the content where it holds words, else by its kind. */
export const pastedFile = (content: Exclude<InsertedContent, { type: 'html' }>): File => {
  switch (content.type) {
    case 'code': {
      const isData = content.language === 'json' || content.language === 'jsonc';
      const name = nameFromContent(content) ?? i18n.t(isData ? 'c:pasted_data' : 'c:pasted_code');
      return textFile(codeText(content.text), name, languageExtension(content.language));
    }
    case 'markdown':
      return textFile(content.text, nameFromContent(content) ?? i18n.t('c:pasted_text'), 'md');
    case 'table':
      return textFile(toCsv(content.rows), i18n.t('c:pasted_table'), 'csv');
    case 'text':
      return textFile(content.text, nameFromContent(content) ?? i18n.t('c:pasted_text'), 'txt');
    default:
      return unhandled(content);
  }
};

export const codeBlockHtml = (text: string, language: string) =>
  `<pre><code data-language="${escapeHtml(codeBlockLanguage(language))}">${escapeHtml(codeText(text))}</code></pre>`;

const codeBlock = (text: string, language: string): InsertedBlock => ({
  type: 'codeBlock',
  props: { language: codeBlockLanguage(language) },
  content: codeText(text),
});

const withLanguageKeys = (blocks: InsertedBlocks): InsertedBlocks =>
  blocks.map((block) => {
    const children = withLanguageKeys(block.children ?? []);
    if (block.type !== 'codeBlock' || typeof block.props?.language !== 'string') return { ...withMappedCells(block, withLanguageKeys), children };
    return { ...block, props: { ...block.props, language: codeBlockLanguage(block.props.language) }, children };
  });

export const markdownBlocks = (editor: CustomBlockNoteEditor, markdown: string) => withLanguageKeys(htmlBlocks(editor, markdownToHTML(markdown)));

// Like ProseMirror's plain-text paste: a paragraph per line that holds text, leading white space kept
const paragraphs = (text: string): InsertedBlocks =>
  text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => ({ type: 'paragraph', content: line }));

const parsedPaste = (editor: CustomBlockNoteEditor, content: InsertedContent): InsertedBlocks => {
  switch (content.type) {
    case 'code':
      return [codeBlock(content.text, content.language)];
    case 'markdown':
      return markdownBlocks(editor, content.text);
    case 'table':
    case 'html':
      return htmlBlocks(editor, content.html);
    case 'text':
      return paragraphs(content.text);
    default:
      return unhandled(content);
  }
};

/** Whether the editor can make nodes of every block: BlockNote throws on some tables its own parse makes. */
const buildable = (editor: CustomBlockNoteEditor, blocks: InsertedBlocks) =>
  blocks.every((block) => {
    try {
      blockToNode(block, editor.pmSchema);
      return true;
    } catch {
      return false;
    }
  });

// Rows filled at their end to the widest: prosemirror-tables fills some short rows at their start
const tableBlock = (rows: string[][], headerRows = 0): InsertedBlock => {
  const width = Math.max(0, ...rows.map((cells) => cells.length));
  return {
    type: 'blockTable',
    content: {
      type: 'blockTableContent',
      ...(headerRows > 0 && { headerRows }),
      rows: rows.map((cells) => ({
        cells: [...cells, ...Array<string>(width - cells.length).fill('')].map((text) => ({
          type: 'blockTableCell' as const,
          content: [{ type: 'paragraph' as const, content: text }],
        })),
      })),
    },
  };
};

/** Blocks the editor can always build: a table without merges, other content as a paragraph per line. */
export const plainBlocks = (content: InsertedContent): InsertedBlocks => {
  if (content.type !== 'table') return paragraphs(content.text);
  const { body } = new DOMParser().parseFromString(content.html, 'text/html');
  const captions = [...body.querySelectorAll('table > caption')].map((caption) => (caption.textContent ?? '').replace(/\s+/g, ' ').trim());
  return [...paragraphs(captions.join('\n')), tableBlock(content.rows)];
};

/** Blocks a paste of `content` makes, outside the editor's paste; parsed per call because they carry fresh ids. */
export const blocksForPaste = (editor: CustomBlockNoteEditor, content: InsertedContent, media: MediaRefContext = {}): InsertedBlocks => {
  let blocks: InsertedBlocks | undefined;
  try {
    blocks = parsedPaste(editor, content);
  } catch {
    // BlockNote's parse throws on some HTML (a paragraph without its inline content element)
  }
  return mediaAsLines(blocks && buildable(editor, blocks) ? blocks : plainBlocks(content), media);
};

/** Caps per file put into a document, `bytes` of the source; a Yjs update holds at most 2 MiB (`yjsMaxUpdateBytes`). */
export const putInLimits = { bytes: 200 * 1024, cells: 1000, blocks: 1000 };

type TableRows = Extract<InsertedBlock['content'], { type: 'blockTableContent' }>['rows'];

const tableRows = (block: InsertedBlock): TableRows => (block.type === 'blockTable' && block.content ? block.content.rows : []);

// The blocks of each cell, then the children
const innerBlocks = (block: InsertedBlock): InsertedBlocks => [
  ...tableRows(block).flatMap(({ cells }) => cells.flatMap((cell) => cell.content ?? [])),
  ...(block.children ?? []),
];

// A cell's first block comes with the cell, which `countCells` counts
const blocksPastFirstInCells = (block: InsertedBlock) =>
  tableRows(block)
    .flatMap(({ cells }) => cells)
    .reduce((count, cell) => count + Math.max(0, countBlocks(cell.content ?? []) - 1), 0);

const countBlocks = (blocks: InsertedBlocks): number =>
  blocks.reduce((count, block) => count + 1 + blocksPastFirstInCells(block) + countBlocks(block.children ?? []), 0);

// Cells `fixTables` fills a table to: rows times the widest row, row spans from above included
const tableGrid = (rows: TableRows) => {
  // Per row, the change in columns taken by row spans from above
  const carriedFrom = new Array<number>(rows.length + 1).fill(0);
  let carried = 0;
  let width = 0;
  for (const [index, { cells }] of rows.entries()) {
    carried += carriedFrom[index];
    let rowWidth = carried;
    for (const cell of cells) {
      const columns = cell.props?.colspan ?? 1;
      const rowSpan = cell.props?.rowspan ?? 1;
      rowWidth += columns;
      if (rowSpan > 1) {
        carriedFrom[index + 1] += columns;
        carriedFrom[Math.min(rows.length, index + rowSpan)] -= columns;
      }
    }
    width = Math.max(width, rowWidth);
  }
  return rows.length * width;
};

const countCells = (blocks: InsertedBlocks): number =>
  blocks.reduce((count, block) => count + tableGrid(tableRows(block)) + countCells(innerBlocks(block)), 0);

// Ids given once make the measured and the made insertion match; copied HTML brings its document's block ids
const withIds = (blocks: InsertedBlocks): InsertedBlocks =>
  blocks.map((block) => ({ ...withMappedCells(block, withIds), id: crypto.randomUUID(), children: withIds(block.children ?? []) }));

/** Undefined past `putInLimits`; past the byte limit, `parse` never runs. */
export const withinPutInLimits = (source: string, parse: () => InsertedBlocks | undefined): InsertedBlocks | undefined => {
  // UTF-8 takes at least one byte per UTF-16 unit
  if (source.length > putInLimits.bytes || new TextEncoder().encode(source).length > putInLimits.bytes) return undefined;
  const parsed = parse();
  if (!parsed || countBlocks(parsed) > putInLimits.blocks || countCells(parsed) > putInLimits.cells) return undefined;
  return withIds(parsed);
};

/** Replaces a file's block with its blocks within `withinDocumentLimit`; else returns why not. */
export const putInBlocks = (
  editor: CustomBlockNoteEditor,
  id: string,
  blocks: InsertedBlocks | undefined,
): 'unbuildable' | 'too_large' | undefined => {
  if (blocks && !buildable(editor, blocks)) return 'unbuildable';
  return blocks && changeWithinLimit(editor, [replaceBlock(id, blocks)]) ? undefined : 'too_large';
};

const textBlocks = (editor: CustomBlockNoteEditor, format: TextFormat, text: string): InsertedBlocks | undefined => {
  switch (format.type) {
    case 'table': {
      const rows = fromCsv(text, { maxCells: putInLimits.cells });
      return rows && (rows.length > 0 ? [tableBlock(rows, rows.length > 1 ? 1 : 0)] : []);
    }
    case 'markdown':
      return markdownBlocks(editor, text);
    case 'formatted':
      return htmlBlocks(editor, nestedLossyHtml(text));
    case 'code':
      return [codeBlock(text, format.language)];
    case 'text':
      return parsedPaste(editor, classifyText(text));
    default:
      return unhandled(format);
  }
};

const fallbackLanguages: Record<Exclude<TextFormat['type'], 'code'>, string> = {
  table: 'text',
  markdown: 'markdown',
  formatted: 'html',
  text: 'text',
};

/** Blocks a short paste of the text makes, or one code block where the parse throws; undefined past `putInLimits`. */
export const blocksForText = (
  editor: CustomBlockNoteEditor,
  format: TextFormat,
  text: string,
  media: MediaRefContext = {},
): InsertedBlocks | undefined =>
  withinPutInLimits(text, () => {
    const unix = unixLines(withoutBom(text));
    try {
      const blocks = textBlocks(editor, format, unix);
      return blocks && (blocks.length > 0 ? mediaAsLines(blocks, media) : [{ type: 'paragraph' }]);
    } catch {
      return [codeBlock(unix, format.type === 'code' ? format.language : fallbackLanguages[format.type])];
    }
  });
