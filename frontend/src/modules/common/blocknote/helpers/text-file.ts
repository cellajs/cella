// review:unreviewed

import i18n from 'i18next';
import { splitFileName, textFileTypeOf } from 'shared/file-kind';
import { unhandled } from 'shared/utils/unhandled';
import { extensionLanguage, languageName } from '~/modules/common/blocknote/helpers/code-language';
import { unixLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { isTextFile } from '~/modules/common/file-placeholder';

/** Most characters of a text file its block keeps; the description and its Y.Doc store them for every file block. */
export const excerptLength = 400;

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

export const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// Sized to what a preview shows, e.g. a table's header and five rows
const excerptLines: Record<TextFormat['type'], number> = { table: 6, markdown: 10, formatted: 8, code: 8, text: 4 };

// A byte order mark before a Markdown heading makes it a paragraph
export const withoutBom = (text: string) => text.replace(/^\uFEFF/, '');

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
