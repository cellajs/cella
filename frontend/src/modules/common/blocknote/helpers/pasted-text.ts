import { codeBlockLanguage, supportedLanguage } from '~/modules/common/blocknote/helpers/code-language';
import { tableLayout } from '~/modules/common/blocknote/helpers/table-layout';
import { isLayoutTable } from '~/modules/common/blocknote/helpers/table-repair';

/** The most lines pasted text may add to a document before it becomes a file, for an editor that names no limit. */
export const pastedTextMaxLines = 40;

/** The most characters of a text file its block keeps, to show its first lines without a fetch; the description and its Y.Doc store them for every file block. */
export const excerptLength = 400;

/** What a paste holds, by the kind of its content: each goes in as blocks of its own, or past the limit as a file of its own type. */
export type PastedContent =
  /** Blocks copied in an editor of the app. */
  | { type: 'internal' }
  /** No text: files alone, or nothing. */
  | { type: 'none' }
  /** `language` is what the code block stores: a supported key, else the id as given (`python`). */
  | { type: 'code'; text: string; language: string }
  | { type: 'markdown'; text: string }
  /** A table and nothing else around it; `rows` are its cells' texts as the browser lays them out, `listedRows` the rows its HTML lists. */
  | { type: 'table'; html: string; rows: string[][]; listedRows: number }
  /** Formatted text; `text` is the clipboard's plain-text form of it. */
  | { type: 'html'; html: string; text: string }
  | { type: 'text'; text: string };

/** Pasted content that goes into a document: what the editor makes blocks or a file of. */
export type InsertedContent = Exclude<PastedContent, { type: 'internal' | 'none' }>;

type ClipboardData = Pick<DataTransfer, 'types' | 'getData'>;

const maxNameLength = 60;

/** A name pasted content brings, made a file's base name: no reserved characters, bidi controls or leading dots, cut at a word. */
export const fileBaseName = (name: string | undefined) => {
  const clean = (name ?? '')
    .slice(0, 300)
    // A bidi control shows a name's end as something else (`invoice<RLO>gnp.exe` as `invoiceexe.png`)
    .replace(/\p{Cf}+/gu, '')
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = clean.length > maxNameLength ? clean.slice(0, maxNameLength).replace(/\s+\S*$/, '') : clean;
  return cut.replace(/^[.\s]+|[.\s]+$/g, '') || undefined;
};

export const unixLines = (text: string) => text.replace(/\r\n?/g, '\n');

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// Takes comments and trailing commas out of JSON, outside strings; undefined when it holds neither or leaves a string open.
const withoutComments = (text: string) => {
  const out: string[] = [];
  let changed = false;
  let comma = -1;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"' && text[end] !== '\n') end += text[end] === '\\' ? 2 : 1;
      if (text[end] !== '"') return undefined;
      out.push(text.slice(index, end + 1));
      comma = -1;
      index = end + 1;
    } else if (char === '/' && (text[index + 1] === '/' || text[index + 1] === '*')) {
      const close = text[index + 1] === '/' ? text.indexOf('\n', index) : text.indexOf('*/', index + 2);
      index = close === -1 ? text.length : text[index + 1] === '/' ? close : close + 2;
      changed = true;
    } else {
      // A comma waits for the next character that is not white space: before a closing bracket it was a trailing one
      if ((char === ']' || char === '}') && comma >= 0) {
        out[comma] = '';
        changed = true;
      }
      if (char === ',') comma = out.length;
      else if (!/\s/.test(char)) comma = -1;
      out.push(char);
      index += 1;
    }
  }
  return changed ? out.join('') : undefined;
};

const holdsData = (value: unknown) => typeof value === 'object' && value !== null && Object.keys(value).length > 0;

// One line of JSON shorter than this is text: in a sentence it is a value, `[1, 2]`, not a block of data.
const minOneLineJson = 200;

const jsonLanguage = (text: string): 'json' | 'jsonc' | undefined => {
  const trimmed = text.trim();
  if (trimmed.length < minOneLineJson && !trimmed.includes('\n')) return undefined;
  const [first, last] = [trimmed[0], trimmed[trimmed.length - 1]];
  if (!((first === '{' && last === '}') || (first === '[' && last === ']'))) return undefined;
  if (holdsData(parseJson(trimmed))) return 'json';
  const plain = withoutComments(trimmed);
  return plain !== undefined && holdsData(parseJson(plain)) ? 'jsonc' : undefined;
};

// How much of a long paste the line rules read: its first lines decide for all of it.
const sampleLimits = { lines: 200, chars: 64 * 1024, lineChars: 300 };

// Cut to `lineChars`: the line rules below stay linear on them.
const sampleLines = (text: string) => {
  const lines: string[] = [];
  let start = 0;
  while (lines.length < sampleLimits.lines && start < Math.min(text.length, sampleLimits.chars)) {
    const end = text.indexOf('\n', start);
    const lineEnd = end === -1 ? text.length : end;
    const line = text.slice(start, Math.min(lineEnd, start + sampleLimits.lineChars)).trimEnd();
    lines.push(line);
    start = lineEnd + 1;
  }
  return lines;
};

// A line that reads as code: a block's start or end, a statement, a comment, an operator, a declaration, an assignment, a call, a tag or a key.
const codeLinePatterns = [
  /[{[]$/,
  /^\s*[}\])]/,
  /[=()[\]{}]\S*;$|^\s*(return|break|continue)\b.*;$/,
  /^\s*(\/\/|\/\*|\*\/|\*(\s|$)|<!--)/,
  /=>|===|!==|&&|\|\||::|[+\-*/]=/,
  /^\s*(export\s+)?(default\s+)?(declare\s+)?(pub\s+)?(async\s+)?(function\*?|class|interface|enum|def|func|fn|struct|impl)\s+[\w$]+/,
  /^\s*(export\s+)?(const|let|var|type)\s+[\w${[][^=]*=/,
  /^\s*import\s+(type\s+)?([\w$]+|\{[^}]*\}|\*\s+as\s+[\w$]+)(\s*,\s*\{[^}]*\})?\s+from\s+['"]|^\s*import\s+['"]|^\s*import\s+[\w.]+$|^\s*from\s+[\w.]+\s+import\s|^use\s+\w+(::\w+)+/,
  /^\s*[\w$.[\]'"]+\s*=\s*[^=\s>]/,
  /^\s*[\w$.]+\(.*\);?$/,
  /^\s*<\/?[a-zA-Z][\w-]*(\s[^<>]*)?\/?>/,
  /^\s+[\w.-]+:(\s|$)|^[\w.-]+:$/,
  /^\s*(SELECT|FROM|WHERE|(LEFT |INNER )?JOIN|GROUP BY|ORDER BY|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE|ALTER TABLE|VALUES|LIMIT)\b/,
  /^(FROM|RUN|COPY|ADD|WORKDIR|ENV|ARG|EXPOSE|CMD|ENTRYPOINT|USER|LABEL|VOLUME)\s/,
];

const headingLine = /^ {0,3}#{1,6} \S/;
const listLine = /^ {0,3}([-*+]|\d{1,9}[.)]) \S/;
const tableSeparator = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;
const markdownFence = /^ {0,3}(```|~~~)/;
const markdownInline = /\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\(https?:[^)\s]+\)/g;

// A `#` line straight above more text is a comment as often as a heading: a heading needs a blank line after it.
const readsAsMarkdown = (lines: string[]) => {
  let lists = 0;
  let marks = 0;
  for (const [index, line] of lines.entries()) {
    if (line.includes('|') && tableSeparator.test(line.trim())) return true;
    if (headingLine.test(line) && index + 1 < lines.length && !lines[index + 1].trim()) return true;
    if (listLine.test(line)) lists += 1;
    marks += line.match(markdownInline)?.length ?? 0;
  }
  return lists >= 2 || marks >= 2;
};

const shebangLanguages: [RegExp, string][] = [
  [/\b(ba|z|k|da)?sh$/, 'shellscript'],
  [/\bpython[\d.]*$/, 'python'],
  [/\b(node|deno|bun)$/, 'javascript'],
  [/\b(ts-node|tsx)$/, 'typescript'],
  [/\bruby$/, 'ruby'],
  [/\bperl$/, 'perl'],
  [/\bphp$/, 'php'],
];

const shebangLanguage = (line: string) => {
  const interpreter = line.replace(/^#!\s*/, '').split(/\s+/);
  const command = interpreter[0].endsWith('/env') ? (interpreter.find((part, index) => index > 0 && !part.startsWith('-')) ?? '') : interpreter[0];
  return shebangLanguages.find(([pattern]) => pattern.test(command))?.[1] ?? 'text';
};

// Checked in order: Python and Rust before TypeScript, whose type annotations they share.
const languageSigns: [string, RegExp][] = [
  ['python', /^(def \w+\(.*\).*:|class \w+(\(.*\))?:|from [\w.]+ import |import [\w.]+$|(el)?if .+:$)/],
  ['rust', /^(pub\s+)?fn \w+|^use \w+(::\w+)+|\blet mut\b|^impl\b/],
  ['go', /^package \w+$|^func (\(\w+ \*?\w+\) )?\w+\(/],
  ['sql', /^(SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE|ALTER TABLE|WITH \w+ AS)\b/],
  ['dockerfile', /^FROM \S+/],
  [
    'typescript',
    /\b(interface|enum)\s+[A-Z]\w*|\btype\s+[A-Z]\w*(<[^>\n]*>)?\s*=|\b(as const|import type|readonly|declare)\s|[\w$)\]?]\s*:\s*(string|number|boolean|unknown|any|void|never|undefined|null|bigint|Record<[^>\n]*>|Promise<[^>\n]*>|Array<[^>\n]*>|[A-Z][\w.]*(<[^>\n]*>)?)(\[\])?\s*[,)=;{|>]/,
  ],
  [
    'javascript',
    /\b(const|let|var)\s+[\w${[]|\bfunction\b|=>|\brequire\(|\bimport\s[^\n]+\sfrom\s+['"]|\bexport\s+(default|const|function|class)\b|\bconsole\.\w+\(/,
  ],
];

const guessLanguage = (lines: string[]) => {
  if (/^<(!doctype|[a-z][\w-]*)[\s>/]/i.test(lines[0]?.trim() ?? '')) return 'html';
  for (const [language, sign] of languageSigns) if (lines.some((line) => sign.test(line.trim()))) return language;
  return 'text';
};

/** Plain text by what its first lines read as; one line stays text (in a sentence it is a word, a link or a command), as does text it is unsure of. */
export const classifyText = (text: string): Extract<PastedContent, { type: 'code' | 'markdown' | 'text' }> => {
  const unix = unixLines(text);
  const json = jsonLanguage(unix);
  if (json) return { type: 'code', text: unix, language: json };

  const all = sampleLines(unix);
  const lines = all.filter((line) => line.trim());
  if (lines.length < 2) return { type: 'text', text: unix };
  if (lines[0].startsWith('#!')) return { type: 'code', text: unix, language: shebangLanguage(lines[0]) };
  if (lines.some((line) => markdownFence.test(line))) return { type: 'markdown', text: unix };

  const code = lines.filter((line) => codeLinePatterns.some((pattern) => pattern.test(line))).length;
  if (code * 2 >= lines.length) return { type: 'code', text: unix, language: guessLanguage(lines) };
  if (readsAsMarkdown(all)) return { type: 'markdown', text: unix };
  return { type: 'text', text: unix };
};

const readVscodeMode = (raw: string): string | undefined => {
  const data = raw ? parseJson(raw) : undefined;
  const mode = typeof data === 'object' && data !== null && 'mode' in data ? data.mode : undefined;
  return typeof mode === 'string' && mode ? mode : undefined;
};

// Keeps a cell's line breaks; any other run of white space becomes one space.
const cellText = (cell: HTMLTableCellElement) => {
  for (const lineBreak of cell.querySelectorAll('br')) lineBreak.replaceWith('\u2028');
  return (cell.textContent ?? '').replace(/\s+/g, (space) => (space.includes('\u2028') ? '\n' : ' ')).trim();
};

const visibleText = (node: Node) => (node.textContent ?? '').replace(/\s+/g, '');

// A code editor copies code as formatted text that shows one preformatted block alone (JetBrains).
const soleElement = (html: string): Extract<PastedContent, { type: 'table' | 'code' }> | undefined => {
  if (!/<(table|pre)[\s>]/i.test(html)) return undefined;
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const element of body.querySelectorAll('style, script, template, title, meta, link')) element.remove();
  const sole = (selector: string) => {
    const found = body.querySelectorAll(selector);
    return found.length === 1 && visibleText(body) === visibleText(found[0]) ? found[0] : undefined;
  };
  const table = sole('table');
  // A layout table goes in as its cells' content, which is formatted text
  if (table instanceof HTMLTableElement && !isLayoutTable(table)) {
    // A merged cell's other slots stay empty: "Put in" builds a table without merges, where its text then shows once, in the row and column it starts in
    const rows =
      tableLayout(table)?.map((row) => row.map((cell) => (cell ? cellText(cell) : ''))) ?? [...table.rows].map((row) => [...row.cells].map(cellText));
    return rows.length > 0 ? { type: 'table', html, rows, listedRows: table.rows.length } : undefined;
  }
  const pre = sole('pre');
  if (!pre) return undefined;
  const named = pre.querySelector('code')?.className.match(/language-([\w-]+)/)?.[1] ?? pre.getAttribute('data-language');
  const text = unixLines(pre.textContent ?? '');
  return { type: 'code', text, language: named ? codeBlockLanguage(named) : guessLanguage(sampleLines(text).filter((line) => line.trim())) };
};

/** What a clipboard holds, read in order: blocks of the app, a VS Code copy, JSON, formatted text, Markdown, then plain text by what it reads as. */
export const classifyPaste = (data: ClipboardData): PastedContent => {
  if (data.types.includes('blocknote/html')) return { type: 'internal' };

  const text = unixLines(data.getData('text/plain'));
  const mode = data.types.includes('vscode-editor-data') ? readVscodeMode(data.getData('vscode-editor-data')) : undefined;
  if (mode && text) {
    if (supportedLanguage(mode) === 'markdown') return { type: 'markdown', text };
    return { type: 'code', text, language: codeBlockLanguage(mode) };
  }

  const json = jsonLanguage(text);
  if (json) return { type: 'code', text, language: json };

  const html = data.getData('text/html');
  if (html.trim()) {
    const sole = soleElement(html);
    if (sole?.type === 'code' && text.trim()) return { ...sole, text };
    return sole ?? { type: 'html', html, text };
  }

  const markdown = unixLines(data.getData('text/markdown'));
  if (markdown.trim()) return { type: 'markdown', text: markdown };
  return text.trim() ? classifyText(text) : { type: 'none' };
};

/**
 * The lines `text` takes in `blockElement` at its current width, each line of the text wrapping into as many rows as
 * its measured width needs. Counting stops once past `stopAfter`. Without a canvas (a test) every line counts once.
 */
export const countRenderedLines = (text: string, blockElement: HTMLElement | null | undefined, stopAfter: number): number => {
  const context = blockElement?.ownerDocument.createElement('canvas').getContext('2d');
  const width = blockElement?.clientWidth ?? 0;
  if (!blockElement || !context || width <= 0) return text.split('\n').length;

  const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(blockElement);
  context.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;

  let count = 0;
  let start = 0;
  while (start <= text.length && count <= stopAfter) {
    const end = text.indexOf('\n', start);
    const line = text.slice(start, end === -1 ? text.length : end);
    count += Math.max(1, Math.ceil(context.measureText(line).width / width));
    if (end === -1) break;
    start = end + 1;
  }
  return count;
};
