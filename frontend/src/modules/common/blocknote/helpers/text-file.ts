import {
  blockToNode,
  docToBlocks,
  getBlock,
  getColspan,
  getRowspan,
  markdownToHTML,
  normalizeOfficeHTML,
  removeAndInsertBlocks,
} from '@blocknote/core';
import i18n from 'i18next';
import type { EditorState, Transaction } from 'prosemirror-state';
import { documentLimitExceeded, documentRequestBytes, maxDocumentRequestBytes } from 'shared/utils/document-limits';
import { splitFileName, textFileTypeOf } from 'shared/utils/file-kind';
import type { MediaRefContext } from 'shared/utils/media-ref';
import { isTextFile } from '~/modules/attachment/file-placeholder';
import { documentGuardKey } from '~/modules/common/blocknote/document-guard-extension';
import { codeBlockLanguage, extensionLanguage, languageExtension, languageName } from '~/modules/common/blocknote/helpers/code-language';
import { fromCsv, toCsv } from '~/modules/common/blocknote/helpers/csv';
import { mediaAsLines, type PastedMediaOptions } from '~/modules/common/blocknote/helpers/pasted-media';
import { classifyText, excerptLength, fileBaseName, type PastedContent, unixLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { repairTables } from '~/modules/common/blocknote/helpers/table-repair';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

/** Blocks for any editor to insert; a parsed block carries an id of its own. */
export type InsertedBlocks = Parameters<AnyBlockNoteEditor['insertBlocks']>[0];

/** Pasted content that goes into a document: what the editor makes blocks or a file of. */
export type InsertedContent = Exclude<PastedContent, { type: 'internal' | 'none' }>;

/** How a text file goes back into a document: a table, Markdown, formatted text a paste kept as BlockNote's HTML, code kept verbatim in a language, or plain text read for what it is. */
export type TextFormat = { type: 'table' } | { type: 'markdown' } | { type: 'formatted' } | { type: 'code'; language: string } | { type: 'text' };

/** The first line of a file of formatted text a paste makes, which stored files carry: it tells the file from HTML code, and a browser reads it as UTF-8. */
export const formattedTextHeader = '<!doctype html><meta charset="utf-8"><meta name="generator" content="BlockNote">';

/** A text file's format, by its name's extension before its content type: any extension but a table's, Markdown's or plain text's names code; HTML that starts with `formattedTextHeader` is formatted text. */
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

/** The name of a text file's format, for its size line: Markdown, CSV, a language's; undefined for plain text, a language without a name and any other file. */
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
    default:
      return undefined;
  }
};

// By what its preview shows: a table's header and five rows, the first lines of code.
const excerptLines: Record<TextFormat['type'], number> = { table: 6, markdown: 10, formatted: 8, code: 8, text: 4 };

// A byte order mark before a Markdown heading makes it a paragraph
const withoutBom = (text: string) => text.replace(/^\uFEFF/, '');

// A cut between the two halves of a character would leave half of it, which no text holds
const sliceWhole = (text: string, length: number) => text.slice(0, /[\uD800-\uDBFF]/.test(text[length - 1] ?? '') ? length - 1 : length);

// A cut inside an element's tag closes it again with nothing in it; a line break, a rule or a picture shows without text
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

// As a preview draws it: BlockNote's wrappers and attributes dropped, a top-level element a line, a first one past `excerptLength` cut and closed again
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

/** The start of a text file its block keeps: whole lines up to its format's count and `excerptLength` characters; only a longer first line is cut. */
export const excerptOf = (content: string, format: TextFormat) => {
  const text = withoutBom(content);
  // Its header does not count: it tells the format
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

/** An excerpt as its preview shows it, with `\n` line ends. Where the file goes on, a last line without its end is left out: an older excerpt is a fixed number of characters. */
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
};

const firstHtmlTitle = (text: string) => {
  const title = /<(title|h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/i.exec(text.slice(0, nameScanChars))?.[2];
  return title?.replace(/<[^>]*>/g, '');
};

const firstDeclaredName = (text: string) =>
  /^[ \t]*(?:export[ \t]+)?(?:default[ \t]+)?(?:declare[ \t]+)?(?:pub[ \t]+)?(?:abstract[ \t]+)?(?:async[ \t]+)?(?:function\*?|class|interface|type|enum|const|let|var|def|func|fn|struct)[ \t]+([A-Za-z_$][\w$]*)/m.exec(
    text.slice(0, nameScanChars),
  )?.[1];

/** The name content gives its file, before the extension: the first declared name of code, the first heading of Markdown. */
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

// A top-level element a line, parsed in a document of its own: a person reading the file finds the blocks
const htmlLines = (html: string) => {
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  return [...body.children].map((element) => element.outerHTML).join('\n');
};

// BlockNote throws on some tables as their HTML writes them, and lays others out unlike a browser
const htmlBlocks = (editor: AnyBlockNoteEditor, html: string): InsertedBlocks => editor.tryParseHTMLToBlocks(repairTables(html));

// BlockNote's lossy HTML writes a block nested under a list item after the list, marked with its depth: it goes back into that item
const nestedLossyHtml = (html: string) => {
  if (!html.includes('data-nesting-level')) return html;
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  const levelOf = (element: Element | null, fallback = 0) => Number(element?.getAttribute('data-nesting-level') ?? fallback);
  // The last list item at each depth, as the document reads so far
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

const mediaContentTypes = ['image', 'video', 'audio', 'file'].map((type) => `[data-content-type="${type}"]`).join(', ');

// BlockNote's full HTML keeps a paragraph's nested blocks, which no plain HTML holds; it also draws the editor: its controls, ids and classes stay out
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

/** Formatted text as the file a long paste of it becomes: Markdown where it reads back as the same blocks, else BlockNote's HTML of them. */
export const formattedTextFile = (editor: AnyBlockNoteEditor, html: string, media: PastedMediaOptions) => {
  // Read as BlockNote's own paste reads it, Word's and Google Docs' cleaned up; its media as lines, which BlockNote's exports never build in the page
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
  }
};

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** Code as the HTML of a code block in its language, for the editor's own paste. */
export const codeBlockHtml = (text: string, language: string) =>
  `<pre><code data-language="${escapeHtml(codeBlockLanguage(language))}">${escapeHtml(codeText(text))}</code></pre>`;

const codeBlock = (text: string, language: string): InsertedBlocks[number] => ({
  type: 'codeBlock',
  props: { language: codeBlockLanguage(language) },
  content: codeText(text),
});

const withLanguageKeys = (blocks: InsertedBlocks): InsertedBlocks =>
  blocks.map((block) => ({
    ...block,
    ...(block.type === 'codeBlock' &&
      typeof block.props?.language === 'string' && { props: { ...block.props, language: codeBlockLanguage(block.props.language) } }),
    children: withLanguageKeys(block.children ?? []),
  }));

/** Markdown as the blocks BlockNote parses it into, their code blocks storing language keys. */
export const markdownBlocks = (editor: AnyBlockNoteEditor, markdown: string) => withLanguageKeys(htmlBlocks(editor, markdownToHTML(markdown)));

// As ProseMirror makes them of plain text: one per line that holds text, its leading white space kept.
const paragraphs = (text: string): InsertedBlocks =>
  text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => ({ type: 'paragraph', content: line }));

const parsedPaste = (editor: AnyBlockNoteEditor, content: InsertedContent): InsertedBlocks => {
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
  }
};

/** Whether the editor can make nodes of every block: BlockNote throws on some tables its own parse makes. */
export const buildable = (editor: AnyBlockNoteEditor, blocks: InsertedBlocks) =>
  blocks.every((block) => {
    try {
      blockToNode(block, editor.pmSchema);
      return true;
    } catch {
      return false;
    }
  });

// Rows filled at their end to the widest: prosemirror-tables fills some short rows at their start
const tableBlock = (rows: string[][], headerRows = 0): InsertedBlocks[number] => {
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

/** Content without what the editor may fail to build: a table its captions' lines and its cells' texts as the browser lays them out, without merges; anything else its plain text, a paragraph a line. */
export const plainBlocks = (content: InsertedContent): InsertedBlocks => {
  if (content.type !== 'table') return paragraphs(content.text);
  const { body } = new DOMParser().parseFromString(content.html, 'text/html');
  const captions = [...body.querySelectorAll('table > caption')].map((caption) => (caption.textContent ?? '').replace(/\s+/g, ' ').trim());
  return [...paragraphs(captions.join('\n')), tableBlock(content.rows)];
};

/** The blocks a paste of this content makes without the editor's paste, its media of other sites as lines, `plainBlocks` where the editor cannot build them: parsed per call, as parsed blocks carry fresh ids. */
export const blocksForPaste = (editor: AnyBlockNoteEditor, content: InsertedContent, media: MediaRefContext = {}): InsertedBlocks => {
  let blocks: InsertedBlocks | undefined;
  try {
    blocks = parsedPaste(editor, content);
  } catch {
    // BlockNote's parse throws on some HTML (a paragraph without its inline content element)
  }
  return mediaAsLines(blocks && buildable(editor, blocks) ? blocks : plainBlocks(content), media);
};

/**
 * What "Put in" and a pasted file's fallback (`pasteByKind`) put into a document at most: `bytes` of the parsed string,
 * `blocks` and `cells` converted, `documentBytes` the document with the result (`requestBytes`), the rule a merge and a
 * combine on the server keep too. A Yjs update holds at most 2 MiB (`yjsMaxUpdateBytes`).
 */
export const putInLimits = { bytes: 200 * 1024, cells: 1000, blocks: 1000, documentBytes: maxDocumentRequestBytes };

/** The UTF-8 bytes of blocks' JSON as a JSON string inside a request body, without the quotes around it. */
export const requestBytes = (blocks: unknown) => documentRequestBytes(JSON.stringify(blocks));

const countBlocks = (blocks: InsertedBlocks): number => blocks.reduce((count, block) => count + 1 + countBlocks(block.children ?? []), 0);

// A span the table's map cannot count by (`0`, `-1`, `2.5`, `"x"`) makes it place cells over each other
const countable = (span: number) => Number.isInteger(span) && span >= 1;

// The cells prosemirror-tables' `fixTables` fills a table to: its rows times its widest row, row spans from above included.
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

// Fresh ids, given once: the measured and the made insertion match, and HTML copied from a card brings that card's block ids.
const withIds = (blocks: InsertedBlocks): InsertedBlocks =>
  blocks.map((block) => ({ ...block, id: crypto.randomUUID(), children: withIds(block.children ?? []) }));

/** The blocks `parse` makes of `source`, or undefined past `putInLimits` or where it throws; past the byte limit nothing is parsed. */
export const withinPutInLimits = (source: string, parse: () => InsertedBlocks | undefined): InsertedBlocks | undefined => {
  // UTF-8 takes a byte at least per UTF-16 unit
  if (source.length > putInLimits.bytes || new TextEncoder().encode(source).length > putInLimits.bytes) return undefined;
  let parsed: InsertedBlocks | undefined;
  try {
    parsed = parse();
  } catch {
    // BlockNote's parse throws on some tables (a first row spanning -1 columns): their content has no blocks
    return undefined;
  }
  if (!parsed || countBlocks(parsed) > putInLimits.blocks || countCells(parsed) > putInLimits.cells) return undefined;
  return withIds(parsed);
};

/** Steps on one transaction of the editor's. */
export type DocumentChange = (tr: Transaction) => void;

/** Puts `blocks` in place of a block and its nested blocks after them, a level up: text typed under a file stays where the file was. */
export const replaceBlock =
  (id: string, blocks: InsertedBlocks): DocumentChange =>
  (tr) => {
    const block = getBlock(tr.doc, id);
    if (block) removeAndInsertBlocks(tr, [id], [...blocks, ...block.children]);
  };

/** The editor's state with only the plugins that decide the document a change leaves, such as filling a table's short rows; history, Yjs, highlighting and the document guard, whose refusal would read as a document that fits, are left out. */
export const documentState = (editor: AnyBlockNoteEditor) => {
  const state = editor.prosemirrorState;
  return state.reconfigure({
    plugins: state.plugins.filter(({ spec }) => (spec.appendTransaction || spec.filterTransaction) && spec.key !== documentGuardKey),
  });
};

/** The state `changes` leave, each a transaction of its own applied as the editor applies one, without dispatching. */
export const applyChanges = (state: EditorState, changes: DocumentChange[]) =>
  changes.reduce((next, change) => {
    const tr = next.tr;
    change(tr);
    return next.apply(tr);
  }, state);

/** The state `changes` leave where its document stays within `putInLimits.documentBytes` and the nesting the server takes; undefined past it or where the editor cannot make them. */
export const withinDocumentLimit = (state: EditorState, changes: DocumentChange[]) => {
  try {
    const next = applyChanges(state, changes);
    return documentLimitExceeded(JSON.stringify(docToBlocks(next.doc))) ? undefined : next;
  } catch {
    return undefined;
  }
};

/** Makes `changes` in the editor, a transaction each, where they pass `withinDocumentLimit`; false where nothing changed. */
export const changeWithinLimit = (editor: AnyBlockNoteEditor, changes: DocumentChange[]) => {
  if (!withinDocumentLimit(documentState(editor), changes)) return false;
  // Measured as a whole: the guard would judge the first of them with what the later ones take out still in
  for (const change of changes) editor.transact((tr) => change(tr.setMeta(documentGuardKey, 'measured')));
  return true;
};

/** Puts a file's blocks in place of its block (`replaceBlock`) within `withinDocumentLimit`; else why not: a table the editor cannot build, or too large. */
export const putInBlocks = (editor: AnyBlockNoteEditor, id: string, blocks: InsertedBlocks | undefined): 'unbuildable' | 'too_large' | undefined => {
  if (blocks && !buildable(editor, blocks)) return 'unbuildable';
  return blocks && changeWithinLimit(editor, [replaceBlock(id, blocks)]) ? undefined : 'too_large';
};

const textBlocks = (editor: AnyBlockNoteEditor, format: TextFormat, text: string): InsertedBlocks | undefined => {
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
  }
};

const fallbackLanguages: Record<Exclude<TextFormat['type'], 'code'>, string> = {
  table: 'text',
  markdown: 'markdown',
  formatted: 'html',
  text: 'text',
};

/** A text file's content as the blocks a short paste of it would make, its media of other sites as lines, verbatim as code where the editor cannot parse it; undefined past `withinPutInLimits`. */
export const blocksForText = (
  editor: AnyBlockNoteEditor,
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
