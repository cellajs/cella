// review:unreviewed

import { blockToNode, getColspan, getRowspan, markdownToHTML, normalizeOfficeHTML } from '@blocknote/core';
import i18n from 'i18next';
import type { MediaRefContext } from 'shared/documents/media-ref';
import { mediaBlockTypes } from 'shared/documents/text-from-block';
import { splitFileName, textFileTypeOf } from 'shared/file-kind';
import { unhandled } from 'shared/utils/unhandled';
import { isTextFile } from '~/modules/attachment/file-placeholder';
import { changeWithinLimit, replaceBlock } from '~/modules/common/blocknote/document-guard-extension';
import { codeBlockLanguage, extensionLanguage, languageExtension, languageName } from '~/modules/common/blocknote/helpers/code-language';
import { fromCsv, toCsv } from '~/modules/common/blocknote/helpers/csv';
import { mediaAsLines, type PastedMediaOptions } from '~/modules/common/blocknote/helpers/pasted-media';
import { classifyText, excerptLength, fileBaseName, type InsertedContent, unixLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { repairTables } from '~/modules/common/blocknote/helpers/table-repair';
import type { CustomBlockNoteEditor, InsertedBlock, InsertedBlocks } from '~/modules/common/blocknote/types';

/** How a text file goes back into a document; `formatted` is the BlockNote HTML a paste was saved as. */
export type TextFormat = { type: 'table' } | { type: 'markdown' } | { type: 'formatted' } | { type: 'code'; language: string } | { type: 'text' };

/** Tells a formatted-text file from HTML code and makes a browser read it as UTF-8. Stored files start with it. */
export const formattedTextHeader = '<!doctype html><meta charset="utf-8"><meta name="generator" content="BlockNote">';

/** Decides by extension before content type; an extension that names no table, Markdown or plain text means code. */
export const textFormatOf = (name: string, mimeType?: string, excerpt?: string): TextFormat | undefined => {
  if (!isTextFile(mimeType, name)) return undefined;
  const type = textFileTypeOf(name) ?? mimeType ?? '';
  if (/csv|tab-separated/.test(type)) return { type: 'table' };
  const { extension } = splitFileName(name);
  if (type.includes('markdown')) return { type: 'markdown' };
  if (type.includes('html') && excerpt?.startsWith(formattedTextHeader)) return { type: 'formatted' };
  if (!extension || extension === 'txt' || extension === 'text') return type.includes('json') ? { type: 'code', language: 'json' } : { type: 'text' };
  return { type: 'code', language: extensionLanguage(extension) };
};

/** Format name for a text file's size line; undefined for plain text, an unnamed language and any other file. */
export const textFormatName = (name: string, mimeType?: string, excerpt?: string): string | undefined => {
  const format = textFormatOf(name, mimeType, excerpt);
  switch (format?.type) {
    case 'markdown':
      return languageName('markdown');
    case 'formatted':
      return i18n.t('c:file_kind_formatted_text');
    case 'table':
      return i18n.t((textFileTypeOf(name) ?? mimeType ?? '').includes('tab-separated') ? 'c:file_kind_tsv' : 'c:file_kind_csv');
    case 'code':
      return languageName(format.language);
    case 'text':
    case undefined:
      return undefined;
    default:
      return unhandled(format);
  }
};

// Sized to what a preview shows, e.g. a table's header and five rows
const excerptLines: Record<TextFormat['type'], number> = { table: 6, markdown: 10, formatted: 8, code: 8, text: 4 };

// A byte order mark before a Markdown heading makes it a paragraph
const withoutBom = (text: string) => text.replace(/^\uFEFF/, '');

// A cut inside a surrogate pair would leave half a character, which is no valid text
const sliceWhole = (text: string, length: number) => text.slice(0, /[\uD800-\uDBFF]/.test(text[length - 1] ?? '') ? length - 1 : length);

// Drops the empty elements a cut leaves at the end; a line break, a rule or a picture shows without text and stays
const dropEmptyEnd = (parent: Node) => {
  const last = parent.lastChild;
  if (!(last instanceof Element) || /^(BR|HR|IMG)$/.test(last.tagName)) return;
  if (last.textContent?.trim() || last.querySelector('br, hr, img')) return dropEmptyEnd(last);
  last.remove();
  dropEmptyEnd(parent);
};

const closedCut = (html: string, body: HTMLElement) => {
  for (let length = excerptLength; length > 0; ) {
    body.innerHTML = sliceWhole(html, length);
    dropEmptyEnd(body);
    if (body.innerHTML.length <= excerptLength) return body.innerHTML;
    length -= body.innerHTML.length - excerptLength;
  }
  return '';
};

// One top-level element per line, as a preview draws it, without BlockNote's wrappers and attributes
const formattedExcerpt = (html: string) => {
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  // Anyone may upload an `.html`: what never shows stays out of the excerpt the description stores
  for (const hidden of body.querySelectorAll('script, style, template, title, noscript')) hidden.remove();
  for (const wrapper of [...body.querySelectorAll('div, span')]) wrapper.replaceWith(...wrapper.childNodes);
  for (const element of body.querySelectorAll('*')) for (const name of element.getAttributeNames()) element.removeAttribute(name);
  const lines = [...body.childNodes].flatMap((node) =>
    node instanceof Element ? [node.outerHTML] : node.textContent?.trim() ? [`<p>${escapeHtml(node.textContent.trim())}</p>`] : [],
  );
  let excerpt = '';
  for (const line of lines.slice(0, excerptLines.formatted)) {
    if (excerpt.length + line.length + 1 > excerptLength) return excerpt || closedCut(line, body);
    excerpt += `${line}\n`;
  }
  return excerpt;
};

/** Whole lines up to the format's count and `excerptLength` characters; only a longer first line is cut. */
export const excerptOf = (content: string, format: TextFormat) => {
  const text = withoutBom(content);
  // `formattedTextHeader` tells the format and does not count toward the excerpt's length
  if (text.startsWith(formattedTextHeader)) return `${formattedTextHeader}\n${formattedExcerpt(text.slice(formattedTextHeader.length))}`;
  let end = 0;
  for (let line = 0; line < excerptLines[format.type] && end < text.length; line++) {
    const lineEnd = text.indexOf('\n', end);
    const next = lineEnd === -1 ? text.length : lineEnd + 1;
    if (next > excerptLength) return end > 0 ? text.slice(0, end) : sliceWhole(text, excerptLength);
    end = next;
  }
  return text.slice(0, end);
};

/** Drops an unended last line while the file goes on: a stored excerpt can end inside a line. */
export const excerptPreview = (excerpt: string, size: number) => {
  const truncated = !size || new TextEncoder().encode(excerpt).length < size;
  const unix = unixLines(withoutBom(excerpt));
  const lastLineEnd = unix.lastIndexOf('\n');
  const whole = truncated && !unix.endsWith('\n') && lastLineEnd >= 0 ? unix.slice(0, lastLineEnd + 1) : unix;
  return { text: whole.replace(/\n$/, ''), truncated };
};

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

const firstHtmlTitle = (text: string) => {
  const title = /<(title|h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/i.exec(text.slice(0, nameScanChars))?.[2];
  // An inert document drops the tags and decodes entities such as `&amp;`
  return title === undefined ? undefined : (new DOMParser().parseFromString(title, 'text/html').body.textContent ?? undefined);
};

const firstDeclaredName = (text: string) =>
  /^[ \t]*(?:export[ \t]+)?(?:default[ \t]+)?(?:declare[ \t]+)?(?:pub[ \t]+)?(?:abstract[ \t]+)?(?:async[ \t]+)?(?:function\*?|class|interface|type|enum|const|let|var|def|func|fn|struct)[ \t]+([A-Za-z_$][\w$]*)/m.exec(
    text.slice(0, nameScanChars),
  )?.[1];

/** File name without extension, from code's first declared name or Markdown's first heading. */
export const nameFromContent = (content: { type: InsertedContent['type']; text: string; language?: string }): string | undefined => {
  if (content.type === 'markdown') return fileBaseName(firstMarkdownHeading(content.text));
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
    const list = element.matches('ul, ol');
    const level = levelOf(list ? element.querySelector(':scope > li') : element);
    const parent = level > 0 ? items[level - 1] : undefined;
    if (parent) {
      element.removeAttribute('data-nesting-level');
      parent.append(element);
    }
    items.length = Math.min(items.length, level);
    for (const item of list ? element.querySelectorAll('li') : []) {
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

/** Pasted content as one file of its own type, named from the content where it names itself, else by its kind. */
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
      return textFile(content.text, i18n.t('c:pasted_text'), 'txt');
    default:
      return unhandled(content);
  }
};

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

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
    if (block.type !== 'codeBlock' || typeof block.props?.language !== 'string') return { ...block, children };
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
    type: 'table',
    content: {
      type: 'tableContent',
      ...(headerRows > 0 && { headerRows }),
      rows: rows.map((cells) => ({ cells: [...cells, ...Array<string>(width - cells.length).fill('')] })),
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

const countBlocks = (blocks: InsertedBlocks): number => blocks.reduce((count, block) => count + 1 + countBlocks(block.children ?? []), 0);

// The table's map places cells over each other on a span that is not a positive integer
const countable = (span: number) => Number.isInteger(span) && span >= 1;

// Cells `fixTables` fills a table to: rows times the widest row, row spans from above included
const tableGrid = (rows: { cells: Parameters<typeof getColspan>[0][] }[]) => {
  // Per row, the change in columns taken by row spans from above
  const carriedFrom = new Array<number>(rows.length + 1).fill(0);
  let carried = 0;
  let width = 0;
  for (const [index, { cells }] of rows.entries()) {
    carried += carriedFrom[index];
    let rowWidth = carried;
    for (const cell of cells) {
      const columns = getColspan(cell);
      const rowSpan = getRowspan(cell);
      if (!countable(columns) || !countable(rowSpan)) return Number.POSITIVE_INFINITY;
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
  blocks.reduce((count, block) => {
    const rows = block.type === 'table' && typeof block.content === 'object' && 'rows' in block.content ? block.content.rows : [];
    return count + tableGrid(rows) + countCells(block.children ?? []);
  }, 0);

// Ids given once make the measured and the made insertion match; copied HTML brings its document's block ids
const withIds = (blocks: InsertedBlocks): InsertedBlocks =>
  blocks.map((block) => ({ ...block, id: crypto.randomUUID(), children: withIds(block.children ?? []) }));

/** Undefined past `putInLimits` or when `parse` throws; past the byte limit, `parse` never runs. */
export const withinPutInLimits = (source: string, parse: () => InsertedBlocks | undefined): InsertedBlocks | undefined => {
  // UTF-8 takes at least one byte per UTF-16 unit
  if (source.length > putInLimits.bytes || new TextEncoder().encode(source).length > putInLimits.bytes) return undefined;
  let parsed: InsertedBlocks | undefined;
  try {
    parsed = parse();
  } catch {
    // BlockNote's parse throws on some tables, e.g. a first row spanning -1 columns
    return undefined;
  }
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
