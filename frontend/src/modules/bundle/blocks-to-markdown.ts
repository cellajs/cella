// review:unreviewed

import { maxWalkedBlockLevels } from 'shared/documents/document-limits';
import { attachmentIdOf, blockTableRows, type DescriptionBlock, type DescriptionInline } from 'shared/documents/text-from-block';
import { isRecord } from 'shared/utils/as-record';

/** The href of a media block's file (a path inside a zip, or a URL); null when the file is not available. */
type ResolveFile = (attachmentId: string) => string | null;

type ListKind = 'bullet' | 'numbered' | 'check';
interface Chunk {
  text: string;
  list: ListKind | null;
}
interface Styles {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
}
type Segment = { kind: 'text'; text: string; styles: Styles } | { kind: 'other'; item: DescriptionInline };

const alertNames: Record<string, string> = { info: 'NOTE', success: 'TIP', warning: 'WARNING', error: 'CAUTION' };

const escapeText = (text: string): string => text.replace(/[\\`*_[\]<]/g, '\\$&');

const escapeLineStart = (line: string): string =>
  line.replace(/^(?:([#>+-])|(\d+)([.)]))/, (_, mark, digits, closer) => (mark ? `\\${mark}` : `${digits}\\${closer}`));

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeHref = (href: string): string =>
  href.replace(/[\s()<>]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

/** Text that shows as written on one line of Markdown: no emphasis, link, HTML or block marker. */
export const escapeMarkdownText = (text: string): string => escapeLineStart(escapeText(text));

const allowedSchemes = new Set(['http', 'https', 'mailto']);

/** The href a link may carry: http, https, mailto or a relative one, escaped; null for any other. */
const linkHref = (href: string): string | null => {
  // A browser drops tabs and line breaks anywhere in a URL and controls before it, which could spell a scheme
  const joined = href.replace(/[\t\n\r]/g, '');
  let start = 0;
  while (start < joined.length && joined.charCodeAt(start) <= 0x20) start++;
  const cleaned = joined.slice(start);

  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1];
  if (scheme) return allowedSchemes.has(scheme.toLowerCase()) ? escapeHref(cleaned) : null;
  // `//host` reaches another host, and `\\host` a file share on Windows
  if (/^[\\/]{2}/.test(cleaned)) return null;
  // Markdown decodes entities and backslash escapes in a link, which could spell a scheme
  return escapeHref(cleaned.replace(/[&\\]/g, (char) => (char === '&' ? '%26' : '%5C')));
};

const childrenOf = (block: DescriptionBlock): DescriptionBlock[] => (Array.isArray(block.children) ? block.children : []);

const asInlines = (content: unknown): DescriptionInline[] => (Array.isArray(content) ? content.filter(isRecord) : []);

const longestBacktickRun = (text: string): number => Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));

const codeSpan = (text: string): string => {
  const flat = text.replace(/\n/g, ' ');
  const fence = '`'.repeat(longestBacktickRun(flat) + 1);
  const pad = flat.startsWith('`') || flat.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${flat}${pad}${fence}`;
};

const renderText = (text: string, styles: Styles): string => {
  if (styles.code) return codeSpan(text);
  const [, lead = '', core = '', trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
  if (!core) return text;
  let out = escapeText(core);
  if (styles.italic) out = `*${out}*`;
  if (styles.bold) out = `**${out}**`;
  if (styles.strike) out = `~~${out}~~`;
  return lead + out + trail;
};

const stylesOf = (inline: DescriptionInline): Styles => {
  const styles = isRecord(inline.styles) ? inline.styles : {};
  return { bold: !!styles.bold, italic: !!styles.italic, strike: !!styles.strike, code: !!styles.code };
};

const sameStyles = (a: Styles, b: Styles): boolean => a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code;

const toSegments = (items: DescriptionInline[]): Segment[] => {
  const segments: Segment[] = [];
  for (const item of items) {
    if (item.type !== 'text' || typeof item.text !== 'string') {
      segments.push({ kind: 'other', item });
      continue;
    }
    const styles = stylesOf(item);
    const last = segments[segments.length - 1];
    if (last?.kind === 'text' && sameStyles(last.styles, styles)) last.text += item.text;
    else segments.push({ kind: 'text', text: item.text, styles });
  }
  return segments;
};

/** Inline markup with a raw `\n` where the text broke a line. */
const renderInline = (items: DescriptionInline[], depth = 0): string =>
  depth > maxWalkedBlockLevels
    ? ''
    : toSegments(items)
        .map((segment) => {
          if (segment.kind === 'text') return renderText(segment.text, segment.styles);
          const { item } = segment;
          if (item.type === 'link') {
            const inner = renderInline(asInlines(item.content), depth + 1);
            const href = typeof item.href === 'string' && item.href ? linkHref(item.href) : null;
            return href ? `[${inner}](${href})` : inner;
          }
          if (item.type === 'mention') return typeof item.props?.name === 'string' ? `@${escapeText(item.props.name)}` : '';
          if (typeof item.text === 'string') return escapeText(item.text);
          return renderInline(asInlines(item.content), depth + 1);
        })
        .join('');

const plainInline = (items: DescriptionInline[], depth = 0): string =>
  depth > maxWalkedBlockLevels
    ? ''
    : items
        .map((item) => {
          if (typeof item.text === 'string') return item.text;
          if (item.type === 'mention') return typeof item.props?.name === 'string' ? `@${item.props.name}` : '';
          return plainInline(asInlines(item.content), depth + 1);
        })
        .join('');

const textLines = (items: DescriptionInline[]): string[] =>
  renderInline(items)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(escapeLineStart);

const flatInline = (items: DescriptionInline[]): string => textLines(items).join(' ');

const withHardBreaks = (lines: string[], first: string, rest: string): string =>
  lines.map((line, index) => (index === 0 ? first : rest) + line + (index < lines.length - 1 ? '\\' : '')).join('\n');

const indent = (text: string, pad: string): string =>
  text
    .split('\n')
    .map((line) => (line ? pad + line : line))
    .join('\n');

const join = (chunks: Chunk[]): string =>
  chunks.reduce((out, chunk, index) => {
    if (index === 0) return chunk.text;
    const previous = chunks[index - 1];
    return out + (previous?.list && previous.list === chunk.list ? '\n' : '\n\n') + chunk.text;
  }, '');

const quoteText = (lines: string[], header?: string): string =>
  [header ? `> ${header}` : '', lines.length ? withHardBreaks(lines, '> ', '> ') : ''].filter(Boolean).join('\n') || '>';

const fenced = (code: string, language: string): string => {
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(code) + 1));
  return `${fence}${language}\n${code}\n${fence}`;
};

// remark-gfm ends a cell at a pipe after an even run of backslashes, also in code text and link targets.
const escapeCellPipes = (text: string): string => text.replace(/(\\*)\|/g, (_, run: string) => `${run}${run.length % 2 ? '\\' : ''}\\|`);

// A hard break ends its line with an odd run of backslashes
const hardBreakEnd = /(?<!\\)((?:\\\\)*)\\$/;

// A cell is one line: its blocks' lines join with a `<br>`, which GitHub renders in a table. A hard break's backslash
// goes: it would escape the tag.
const cellText = (blocks: DescriptionBlock[], resolveFile: ResolveFile, depth: number): string =>
  escapeCellPipes(
    join(renderBlocks(blocks, resolveFile, depth))
      .split('\n')
      .map((line) => line.trim().replace(hardBreakEnd, '$1'))
      .filter(Boolean)
      .join('<br>'),
  );

const renderTable = (grid: string[][]): string => {
  const width = Math.max(0, ...grid.map((row) => row.length));
  if (!width) return '';
  const line = (row: string[]) => `| ${Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ')} |`;
  const [header = [], ...body] = grid;
  return [line(header), line(Array.from({ length: width }, () => '---')), ...body.map(line)].join('\n');
};

const renderMedia = (block: DescriptionBlock, resolveFile: ResolveFile): string => {
  const props = block.props ?? {};
  // One line each: a blank line would end the link text and start a block of its own
  const name = (typeof props.name === 'string' && props.name.replace(/\s+/g, ' ').trim()) || 'file';
  const caption = typeof props.caption === 'string' ? props.caption.replace(/\s+/g, ' ').trim() : '';
  const attachmentId = attachmentIdOf(props);
  const url = typeof props.url === 'string' && /^https?:\/\//i.test(props.url) ? props.url : null;
  const resolved = attachmentId ? resolveFile(attachmentId) : url;
  const href = resolved && linkHref(resolved);

  let text: string;
  if (!href) text = `_${escapeText(name)}_`;
  else if (block.type === 'image') text = `![${escapeText(caption || name)}](${href})`;
  else text = `[${escapeText(name)}](${href})`;
  // A linked image shows its caption as the alt text already
  const captionFollows = caption && !(href && block.type === 'image');
  return captionFollows ? `${text}\n\n${flatInline([{ type: 'text', text: caption }])}` : text;
};

const renderLinkCard = (block: DescriptionBlock): string => {
  const props = block.props ?? {};
  const url = typeof props.url === 'string' && /^https?:\/\//i.test(props.url) ? props.url : null;
  const href = url && linkHref(url);
  const title = typeof props.title === 'string' ? props.title.replace(/\s+/g, ' ').trim() : '';
  if (href && url) return `[${escapeText(title || url)}](${href})`;
  return title ? escapeMarkdownText(title) : '';
};

/** The largest number a list marker holds: CommonMark reads no more than nine digits as one. */
const maxListNumber = 999_999_999;

const runLength = (blocks: DescriptionBlock[], from: number): number => {
  let items = 0;
  for (const block of blocks.slice(from)) {
    if (!isRecord(block)) continue;
    if (block.type !== 'numberedListItem') break;
    items++;
  }
  return items;
};

// BlockNote numbers a run from its first item's `start`; a later item's is ignored
const listStart = (block: DescriptionBlock, items: number): number => {
  const start = Number(block.props?.start);
  return Number.isInteger(start) && start > 0 ? Math.max(1, Math.min(start, maxListNumber - items + 1)) : 1;
};

const renderListItem = (marker: string, list: ListKind, block: DescriptionBlock, resolveFile: ResolveFile, depth: number): Chunk => {
  const pad = ' '.repeat(list === 'check' ? 2 : marker.length);
  const lines = textLines(asInlines(block.content));
  const head = lines.length ? withHardBreaks(lines, marker, pad) : marker.trimEnd();
  const kids = renderBlocks(childrenOf(block), resolveFile, depth + 1);
  if (!kids.length) return { text: head, list };
  // A numbered list from another number than 1 folds into the item's text, and into a checklist item's box
  const folds = (lines.length > 0 || list === 'check') && kids[0].list === 'numbered' && !kids[0].text.startsWith('1.');
  const tight = kids[0].list !== null && !folds;
  return { text: head + (tight ? '\n' : '\n\n') + indent(join(kids), pad), list };
};

const renderBlock = (block: DescriptionBlock, run: number, resolveFile: ResolveFile, depth: number): Chunk[] => {
  const content = asInlines(block.content);
  const single = (text: string): Chunk => ({ text, list: null });
  const rest = () => renderBlocks(childrenOf(block), resolveFile, depth + 1);

  switch (block.type) {
    case 'bulletListItem':
      return [renderListItem('- ', 'bullet', block, resolveFile, depth)];
    case 'numberedListItem':
      return [renderListItem(`${run}. `, 'numbered', block, resolveFile, depth)];
    case 'checklistItem':
    case 'checkListItem':
      return [renderListItem(block.props?.checked ? '- [x] ' : '- [ ] ', 'check', block, resolveFile, depth)];
    case 'toggleListItem': {
      const kids = join(rest());
      const summary = escapeHtml(plainInline(content).replace(/\s+/g, ' ').trim());
      return [single(`<details><summary>${summary}</summary>\n\n${kids ? `${kids}\n\n` : ''}</details>`)];
    }
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(block.props?.level) || 1));
      const text = flatInline(content);
      return [single(text ? `${'#'.repeat(level)} ${text}` : '#'.repeat(level)), ...rest()];
    }
    case 'quote':
      return [single(quoteText(textLines(content))), ...rest()];
    case 'notify': {
      const type = typeof block.props?.type === 'string' ? block.props.type : 'info';
      return [single(quoteText(textLines(content), `[!${alertNames[type] ?? 'NOTE'}]`)), ...rest()];
    }
    case 'codeBlock': {
      // One word: a line break or backtick in the info string would end or break the fence
      const language = typeof block.props?.language === 'string' ? (/^[\w+.#-]+/.exec(block.props.language.trim())?.[0] ?? '') : '';
      const code = content
        .map((item) => (typeof item.text === 'string' ? item.text : ''))
        .join('')
        .replace(/\n+$/, '');
      return [single(fenced(code, language === 'text' ? '' : language)), ...rest()];
    }
    case 'image':
    case 'video':
    case 'audio':
    case 'file':
      return [single(renderMedia(block, resolveFile)), ...rest()];
    case 'linkCard': {
      const card = renderLinkCard(block);
      return [...(card ? [single(card)] : []), ...rest()];
    }
    case 'blockTable': {
      const grid = blockTableRows(block.content).map((cells) => cells.map((blocks) => cellText(blocks, resolveFile, depth + 1)));
      const table = renderTable(grid);
      return [...(table ? [single(table)] : []), ...rest()];
    }
    case 'divider':
      return [single('---'), ...rest()];
    case 'paragraph':
      return [single(withHardBreaks(textLines(content), '', '')), ...rest()];
    default: {
      const lines = textLines(content);
      return [...(lines.length ? [single(withHardBreaks(lines, '', ''))] : []), ...rest()];
    }
  }
};

const renderBlocks = (blocks: DescriptionBlock[], resolveFile: ResolveFile, depth = 0): Chunk[] => {
  const chunks: Chunk[] = [];
  if (depth > maxWalkedBlockLevels) return chunks;
  let run = 0;
  for (const [index, block] of blocks.entries()) {
    // A stored description is parsed JSON: an entry may be anything
    if (!isRecord(block)) continue;
    if (block.type !== 'numberedListItem') run = 0;
    else run = run > 0 ? run + 1 : listStart(block, runLength(blocks, index));
    chunks.push(...renderBlock(block, run, resolveFile, depth));
  }
  return chunks;
};

/** GitHub flavored Markdown of a stored description; it links only to http, https, mailto or a relative href. */
export const blocksToMarkdown = (blocks: DescriptionBlock[], resolveFile: ResolveFile): string =>
  join(renderBlocks(blocks, resolveFile)).replace(/^\n+/, '').replace(/\s+$/, '');
