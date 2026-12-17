// review:unreviewed

import { createHash } from 'node:crypto';
import path from 'node:path';
import { createProcessor } from '@mdx-js/mdx';
import type { List, ListItem, Paragraph, PhrasingContent, Root, RootContent } from 'mdast';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { defaultHandlers, type Options, toMarkdown } from 'mdast-util-to-markdown';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import { bareLinkPattern, type DocBlock, type DocItem, type DocList, type InlineText } from '../src/modules/page/inline-editor/doc-blocks.ts';

/** A block of a page the editor can open, at `[start, end)` of its file. */
interface SourceBlock {
  start: number;
  end: number;
  block: DocBlock;
}

/** One entry per top-level block, or per cell of a table; `block` is null for what the editor cannot open. */
interface SourceEntry {
  start: number;
  end: number;
  block: DocBlock | null;
}

// The plugins that decide how the pages parse (vite.config.ts)
const processors = {
  md: createProcessor({ format: 'md', remarkPlugins: [remarkFrontmatter, remarkGfm] }),
  mdx: createProcessor({ format: 'mdx', remarkPlugins: [remarkFrontmatter, remarkGfm] }),
};

const formatOf = (file: string) => (file.endsWith('.mdx') ? 'mdx' : 'md');

const parse = (file: string, source: string): Root => processors[formatOf(file)].parse(source);

const hash = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 10);

/** Release tooling writes it: an edit would not last. */
const isGenerated = (file: string) => path.basename(file) === 'CHANGELOG.md';

// #region Markdown to blocks

const sameStyle = (a: InlineText, b: InlineText) =>
  a.marks.join() === b.marks.join() && a.link?.href === b.link?.href && a.link?.title === b.link?.title;

/** A web or email address that Markdown links by itself. */
const isBareLink = ({ text, link }: InlineText) =>
  !!link && !link.title && /^(https?:\/\/|www\.|[^\s@/]+@)/.test(text) && [text, `http://${text}`, `mailto:${text}`].includes(link.href);

/** One key order for every text: blocks are compared as JSON. */
function joinRuns(texts: InlineText[]): InlineText[] {
  const joined: InlineText[] = [];
  for (const { text, marks, link } of texts) {
    const last = joined.at(-1);
    if (last && sameStyle(last, { text, marks, link })) last.text += text;
    else if (text) joined.push({ text, marks, link: link && { href: link.href, title: link.title } });
  }
  return joined;
}

/** A bare address is plain text, as its author typed it. */
const joinTexts = (texts: InlineText[]) => joinRuns(joinRuns(texts).map((text) => (isBareLink(text) ? { ...text, link: null } : text)));

/** Null when the text holds what the editor has no mark for, such as an image or JSX. */
function readTexts(nodes: PhrasingContent[], style: Omit<InlineText, 'text'> = { marks: [], link: null }): InlineText[] | null {
  const texts: InlineText[] = [];
  for (const node of nodes) {
    // A line break in the source of a paragraph renders as a space.
    if (node.type === 'text') texts.push({ ...style, text: node.value.replace(/\n/g, ' ') });
    else if (node.type === 'inlineCode') texts.push({ ...style, marks: [...style.marks, 'code'], text: node.value });
    else if (node.type === 'strong' || node.type === 'emphasis' || node.type === 'link') {
      const marks = node.type === 'link' ? style.marks : [...new Set([...style.marks, node.type])].sort().reverse();
      const link = node.type === 'link' ? { href: node.url, title: node.title ?? null } : style.link;
      const inner = readTexts(node.children, { marks, link });
      if (!inner) return null;
      texts.push(...inner);
    } else return null;
  }
  return joinTexts(texts);
}

function readItem(item: ListItem): DocItem | null {
  const [first, ...rest] = item.children;
  if (typeof item.checked === 'boolean' || first?.type !== 'paragraph') return null;
  const text = readTexts(first.children);
  const lists = rest.map((child) => (child.type === 'list' ? readList(child) : null));
  return text && lists.every((list) => list !== null) ? { text, lists } : null;
}

function readList(list: List): DocList | null {
  const items = list.children.map(readItem);
  if (!items.every((item) => item !== null)) return null;
  const loose = !!list.spread || list.children.some((item) => item.spread);
  return { type: 'list', start: list.ordered ? (list.start ?? 1) : null, loose, items };
}

function readBlock(node: RootContent): DocBlock | null {
  if (node.type === 'list') return readList(node);
  if (node.type !== 'paragraph' && node.type !== 'heading') return null;
  const text = readTexts(node.children);
  if (!text) return null;
  return node.type === 'heading' ? { type: 'heading', depth: node.depth, text } : { type: 'paragraph', text };
}

function offsetsOf(node: RootContent | PhrasingContent | ListItem): [number, number] {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) throw new Error(`Parsed ${node.type} without a position`);
  return [start, end];
}

function readEntries(root: Root, source: string, visit?: (node: { data?: object }, entry: SourceBlock) => void): SourceEntry[] {
  const entries: SourceEntry[] = [];
  const add = (node: { data?: object }, start: number, end: number, block: DocBlock | null) => {
    entries.push({ start, end, block });
    if (block) visit?.(node, { start, end, block });
  };
  for (const node of root.children) {
    const [start, end] = offsetsOf(node);
    if (node.type !== 'table') {
      add(node, start, end, readBlock(node));
      continue;
    }
    for (const cell of node.children.flatMap((row) => row.children)) {
      const text = readTexts(cell.children);
      const first = cell.children.at(0);
      const last = cell.children.at(-1);
      if (first && last) {
        add(cell, offsetsOf(first)[0], offsetsOf(last)[1], text && { type: 'cell', text });
        continue;
      }
      // An empty cell still opens: its text goes after the pipe and one space.
      const at = cell.position?.start.offset ?? start;
      const inside = at + (/^\|? ?/.exec(source.slice(at))?.[0].length ?? 0);
      add(cell, inside, inside, { type: 'cell', text: [] });
    }
  }
  return entries;
}

/** The blocks of `source` when the editor can open every one of them, else null. */
export function readBlocks(file: string, source: string, isCell: boolean): DocBlock[] | null {
  const root = parse(file, isCell ? `| ${source} |\n| - |` : source);
  const blocks = readEntries(root, source).map((entry) => entry.block);
  return blocks.every((block) => block !== null) ? blocks : null;
}

// #endregion

// #region Blocks to Markdown

const wrappers = ['strong', 'emphasis', 'link'] as const;

/** Whitespace at the edge of marked text loses the mark: `**bold **` is no bold text in Markdown. */
function trimMarks(texts: InlineText[]): InlineText[] {
  const pieces = texts.flatMap((text) => (text.text.match(/\s+|\S+/g) ?? []).map((piece) => ({ ...text, text: piece })));
  const strip = (has: (piece: InlineText) => boolean, remove: (piece: InlineText) => void) => {
    for (const order of [pieces, pieces.toReversed()]) {
      let isInside = false;
      for (const piece of order) {
        if (!has(piece)) isInside = false;
        else if (!isInside && !piece.text.trim()) remove(piece);
        else isInside = true;
      }
    }
  };
  for (const mark of ['strong', 'emphasis', 'code'] as const) {
    strip(
      (piece) => piece.marks.includes(mark),
      (piece) => {
        piece.marks = piece.marks.filter((other) => other !== mark);
      },
    );
  }
  strip(
    (piece) => !!piece.link,
    (piece) => {
      piece.link = null;
    },
  );
  const trimmed = joinTexts(pieces);
  const first = trimmed.at(0);
  if (first) first.text = first.text.trimStart();
  const last = trimmed.at(-1);
  if (last) last.text = last.text.trimEnd();
  return joinTexts(trimmed);
}

const areOneKind = (a: DocList, b: DocList) => (a.start === null) === (b.start === null);

/** The blocks as Markdown can hold them: without empty ones, except a table cell. */
function cleanBlocks(blocks: DocBlock[]): DocBlock[] {
  const cleaned: DocBlock[] = [];
  for (const block of blocks) {
    if (block.type !== 'list') {
      const text = trimMarks(block.text);
      if (text.length || block.type === 'cell') cleaned.push({ ...block, text });
      continue;
    }
    const items = block.items.flatMap((item) => {
      const text = trimMarks(item.text);
      const lists = cleanBlocks(item.lists).filter((list) => list.type === 'list');
      // The items below one without text take its place
      return text.length ? [{ text, lists }] : lists.flatMap((list) => list.items);
    });
    const last = cleaned.at(-1);
    // Markdown reads two lists of one kind side by side as one
    if (last?.type === 'list' && areOneKind(last, block)) {
      cleaned[cleaned.length - 1] = { ...last, loose: last.loose || block.loose, items: [...last.items, ...items] };
    } else if (items.length) cleaned.push({ ...block, items });
  }
  // One item has no blank line between items
  return cleaned.map((block) => (block.type === 'list' ? { ...block, loose: block.loose && block.items.length > 1 } : block));
}

/** Makes links of the bare addresses in a text: their characters are written as typed. */
function nestAddresses(text: string): PhrasingContent[] {
  const nodes: PhrasingContent[] = [];
  let at = 0;
  for (const { 0: address, index } of text.matchAll(bareLinkPattern)) {
    if (index > at) nodes.push({ type: 'text', value: text.slice(at, index) });
    nodes.push({ type: 'link', url: address, children: [{ type: 'text', value: address }] });
    at = index + address.length;
  }
  if (at < text.length) nodes.push({ type: 'text', value: text.slice(at) });
  return nodes;
}

/** Nests the marks of flat texts, the one that spans the most text outermost. */
function nestTexts(texts: InlineText[]): PhrasingContent[] {
  const nodes: PhrasingContent[] = [];
  for (let i = 0; i < texts.length; ) {
    const { text, marks, link } = texts[i];
    const runs = wrappers.map((wrapper) => {
      const isIn = (other: InlineText) =>
        wrapper === 'link'
          ? !!link && other.link?.href === link.href && other.link.title === link.title
          : marks.includes(wrapper) && other.marks.includes(wrapper);
      let end = i;
      while (end < texts.length && isIn(texts[end])) end++;
      return { wrapper, end };
    });
    const { wrapper, end } = runs.reduce((longest, run) => (run.end > longest.end ? run : longest));
    if (end === i) {
      nodes.push(...(marks.includes('code') ? [{ type: 'inlineCode' as const, value: text }] : nestAddresses(text)));
      i++;
      continue;
    }
    const run = texts.slice(i, end);
    if (wrapper === 'link' && link) {
      nodes.push({ type: 'link', url: link.href, title: link.title, children: nestTexts(run.map((inner) => ({ ...inner, link: null }))) });
    } else if (wrapper !== 'link') {
      nodes.push({ type: wrapper, children: nestTexts(run.map((inner) => ({ ...inner, marks: inner.marks.filter((mark) => mark !== wrapper) }))) });
    }
    i = end;
  }
  return nodes;
}

/** The source of every text in `source`, which an unchanged text keeps: only edited text is written anew. */
function textSources(root: Root, source: string): Map<string, string> {
  const sources = new Map<string, string>();
  const walk = (node: Root | RootContent | ListItem) => {
    if (node.type === 'paragraph' || node.type === 'heading') {
      const first = node.children.at(0);
      const last = node.children.at(-1);
      const texts = readTexts(node.children);
      if (first && last && texts) sources.set(JSON.stringify(texts), source.slice(offsetsOf(first)[0], offsetsOf(last)[1]));
    } else if (node.type === 'root' || node.type === 'list' || node.type === 'listItem') for (const child of node.children) walk(child);
  };
  walk(root);
  return sources;
}

function createWriter(file: string, source: string) {
  const sources = textSources(parse(file, source), source);
  const bullet = /^\s*([-*+])\s/.exec(source)?.[1] ?? '-';
  const [first, second] = [...source.matchAll(/^(\d+)([.)])\s/gm)];
  const delimiter = first?.[2] ?? '.';
  // `1. 1. 1.` is a numbered list too
  const step = first && first[1] === second?.[1] ? 0 : 1;
  const options: Options = {
    extensions: [gfmToMarkdown()],
    emphasis: /(?<![\w*])_[^_\s]/.test(source) ? '_' : '*',
    // MDX reads a brace as an expression and any `<` as a tag.
    unsafe: formatOf(file) === 'mdx' ? ['{', '<'].map((character) => ({ character, inConstruct: ['phrasing' as const] })) : [],
    handlers: {
      link: (node, parent, state, info) => {
        const [child] = node.children;
        const isBare =
          node.children.length === 1 && child.type === 'text' && child.value === node.url && node.url.match(bareLinkPattern)?.[0] === node.url;
        return isBare ? node.url : defaultHandlers.link(node, parent, state, info);
      },
      // Inside a word these characters need no backslash: `snake_case`, `user@host`
      text: (node, parent, state, info) =>
        defaultHandlers.text(node, parent, state, info).replace(/(?<=[\p{L}\p{N}])\\(?=_[\p{L}\p{N}])|(?<=\p{L})\\(?=[.:@])/gu, ''),
    },
  };

  const writeText = (texts: InlineText[]) => {
    const paragraph: Paragraph = { type: 'paragraph', children: nestTexts(texts) };
    return sources.get(JSON.stringify(texts)) ?? toMarkdown(paragraph, options).trimEnd();
  };

  const writeList = (list: DocList, indent: string): string =>
    list.items
      .map((item, index) => {
        const marker = list.start === null ? bullet : `${list.start + index * step}${delimiter}`;
        const nested = item.lists.map((inner) => writeList(inner, `${indent}${' '.repeat(marker.length + 1)}`));
        return [`${indent}${marker} ${writeText(item.text)}`, ...nested].join('\n');
      })
      .join(list.loose ? '\n\n' : '\n');

  return (block: DocBlock): string => {
    switch (block.type) {
      case 'paragraph':
        return writeText(block.text);
      case 'heading':
        return `${'#'.repeat(block.depth)} ${writeText(block.text)}`;
      case 'list':
        return writeList(block, '');
      case 'cell':
        return toMarkdown({ type: 'tableCell', children: nestTexts(block.text) }, options).trimEnd();
      default:
        return block satisfies never;
    }
  };
}

// #endregion

/** Puts blocks at `[start, end)` of `base` with the blank lines they need; no blocks remove the range and its blank line. */
function spliceBlocks(base: string, start: number, end: number, blocks: DocBlock[], markdown: string): string {
  const before = base.slice(0, start);
  const after = base.slice(end);
  if (blocks.at(0)?.type === 'cell') return before + markdown + after;
  if (!markdown) return after.trim() ? before + after.replace(/^\n{1,2}/, '') : `${before.trimEnd()}\n`;
  if (start === end) return `${before.trimEnd()}\n\n${markdown}\n\n${after.trimStart()}`;
  // Text right below a heading would join a paragraph that now ends the range.
  const needsBlankLine = /^\n[^\n]/.test(after) && base[start] === '#' && blocks.at(-1)?.type !== 'heading';
  return before + markdown + (needsBlankLine ? '\n' : '') + after;
}

const describe = (entries: SourceEntry[], source: string) =>
  entries.map(({ start, end, block }) => (block ? JSON.stringify(cleanBlocks([block])) : source.slice(start, end)));

const refusal = 'Markdown cannot hold this text at this spot. Nothing is written.';

/** The lists right above and below a range, when removing it makes them one list. */
function listsAround(entries: SourceEntry[], start: number, end: number) {
  const above = entries.findLast((entry) => entry.end <= start);
  const below = entries.find((entry) => entry.start >= end);
  if (above?.block?.type !== 'list' || below?.block?.type !== 'list' || !areOneKind(above.block, below.block)) return undefined;
  return { start: above.start, end: below.end, blocks: [above.block, below.block] };
}

/**
 * Writes `blocks` at `[start, end)` of `base`, a file's text, and reads the result back.
 * @throws when the result would read differently from the blocks, or would change any other part of the file.
 */
export function writeBlocks(file: string, base: string, start: number, end: number, blocks: DocBlock[]): string {
  const cleaned = cleanBlocks(blocks);
  const entries = readEntries(parse(file, base), base);
  const lists = cleaned.length ? undefined : listsAround(entries, start, end);
  if (lists) return writeBlocks(file, base, lists.start, lists.end, lists.blocks);

  const isCell = blocks.some((block) => block.type === 'cell');
  const write = createWriter(file, isCell ? '' : base.slice(start, end));
  const next = spliceBlocks(base, start, end, cleaned, cleaned.map(write).join('\n\n'));

  const kept = (entry: SourceEntry) => entry.end < start || entry.start > end || (start === end && !isCell && entry.start >= end);
  const first = entries.findIndex((entry) => !kept(entry));
  const at = first === -1 ? entries.findLastIndex((entry) => entry.end <= start) + 1 : first;
  const expected = describe(entries.filter(kept), base);
  expected.splice(at, 0, ...cleaned.map((block) => JSON.stringify([block])));
  const written = describe(readEntries(parse(file, next), next), next);
  if (written.length !== expected.length || written.some((entry, index) => entry !== expected[index])) throw new Error(refusal);
  return next;
}

/** @throws when `next` holds what `current` does not and the editor cannot write, such as JSX: two edits side by side can add up to it. */
export function requireOnlyText(file: string, current: string, next: string) {
  const otherParts = (source: string) =>
    readEntries(parse(file, source), source).flatMap(({ start, end, block }) => (block ? [] : [source.slice(start, end)]));
  const known = new Set(otherParts(current));
  if (otherParts(next).some((part) => !known.has(part))) throw new Error(refusal);
}

/** Start of the `data-doc-block` value of every block of a file with this text. */
export const blockVersion = (file: string, source: string) => `${file}@${hash(source)}`;

const refPattern = /^(?<file>[^@]+)@[0-9a-f]+#(?<start>\d+)-(?<block>[0-9a-f]+)$/;

/** The file a `data-doc-block` value names, or null when it is none. */
export const fileOfRef = (ref: string): string | null => refPattern.exec(ref)?.groups?.file ?? null;

/** Finds the block a rendered page showed, also after the text around it changed; undefined once it changed itself. */
export function findBlock(ref: string, source: string): SourceBlock | undefined {
  const groups = refPattern.exec(ref)?.groups;
  if (!groups || isGenerated(groups.file)) return undefined;
  const distance = (entry: { start: number }) => Math.abs(entry.start - Number(groups.start));
  return readEntries(parse(groups.file, source), source)
    .flatMap(({ start, end, block }) => (block && hash(source.slice(start, end)) === groups.block ? [{ start, end, block }] : []))
    .sort((a, b) => distance(a) - distance(b))
    .at(0);
}

/** Dev only: names each block's place in its source file in `data-doc-block`, which the in-page editor opens. */
export function remarkDocBlocks({ repoRoot }: { repoRoot: string }) {
  return (tree: Root, vfile: { path?: string; value: unknown }) => {
    if (!vfile.path) return;
    const file = path.relative(repoRoot, vfile.path).replaceAll(path.sep, '/');
    if (isGenerated(file)) return;
    const source = String(vfile.value);
    const version = blockVersion(file, source);
    readEntries(tree, source, (node, { start, end }) => {
      node.data = { ...node.data, hProperties: { dataDocBlock: `${version}#${start}-${hash(source.slice(start, end))}` } };
    });
  };
}
