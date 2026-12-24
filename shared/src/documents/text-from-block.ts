// review:unreviewed

import { isRecord } from '../utils/as-record.ts';
import { isUuid } from '../utils/entity-id.ts';
import { parseJson } from '../utils/parse-json.ts';

/** Block types that hold one file: its reference in the `url` prop, its file name in `name`. */
const mediaBlockTypeNames = ['audio', 'video', 'image', 'file'] as const;

export type MediaBlockType = (typeof mediaBlockTypeNames)[number];

export const mediaBlockTypes: ReadonlySet<string> = new Set(mediaBlockTypeNames);

/** Copied from `linkCardConfig` to avoid importing BlockNote. */
export const linkCardBlockType = 'linkCard';

/** Whether a block of this type references an attachment row (file or link). */
export const holdsAttachment = (type: string) => mediaBlockTypes.has(type) || type === linkCardBlockType;

/** The `attachmentId` prop, else an id-shaped `url` from older blocks; undefined when neither is a UUID. */
export const attachmentIdOf = (props: { attachmentId?: unknown; url?: unknown } | undefined): string | undefined => {
  for (const ref of [props?.attachmentId, props?.url]) if (typeof ref === 'string' && isUuid(ref)) return ref;
  return undefined;
};

/** One inline item: styled text, a link with its words in `content`, or a custom node such as a mention. */
export interface DescriptionInline {
  type?: string;
  text?: unknown;
  href?: unknown;
  content?: unknown;
  styles?: unknown;
  props?: Record<string, unknown>;
}

/** A stored block, loose enough that BlockNote's `Block` and the editor's blocks both fit it. */
export interface DescriptionBlock {
  id?: unknown;
  type: string;
  props?: Record<string, unknown>;
  content?: DescriptionInline[] | { type: 'blockTableContent'; rows: { cells: unknown[] }[] };
  children?: DescriptionBlock[];
}

const commonHostSuffixes = new Set(['com', 'org', 'net', 'io', 'app', 'dev', 'co', 'ai', 'nl']);

const parseUrl = (rawUrl: string): URL | null => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    return new URL(trimmed);
  } catch {
    if (!/^www\./i.test(trimmed)) return null;
    try {
      return new URL(`https://${trimmed}`);
    } catch {
      return null;
    }
  }
};

/** Search terms from a URL's host and path; the query and fragment, which may hold tokens, are never indexed. */
export const searchableTextFromUrl = (rawUrl: string): string => {
  const url = parseUrl(rawUrl);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return '';

  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  const hostParts = hostname.split('.').filter((part) => part && !commonHostSuffixes.has(part));
  const decodedPath = url.pathname
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join(' ');

  return [hostname, ...hostParts, decodedPath].filter(Boolean).join(' ');
};

const collapseWhitespace = (text: string): string => text.replace(/\s+/g, ' ').trim();

const inlineText = (inline: DescriptionInline): string => {
  if (typeof inline.text === 'string') return inline.text;
  if (inline.type === 'mention') return typeof inline.props?.name === 'string' ? `@${inline.props.name}` : '';
  if (Array.isArray(inline.content)) return inlineContentText(inline.content);
  return '';
};

const inlineContentText = (content: DescriptionInline[]): string => collapseWhitespace(content.map(inlineText).join(' '));

const blocksOf = (value: unknown): DescriptionBlock[] => (Array.isArray(value) ? value : []);

/** A block table's cells as their blocks, row by row; empty for any other content. */
export const blockTableRows = (content: unknown): DescriptionBlock[][][] =>
  isRecord(content) && content.type === 'blockTableContent' && Array.isArray(content.rows)
    ? content.rows.map((row) =>
        (isRecord(row) && Array.isArray(row.cells) ? row.cells : []).map((cell) => (isRecord(cell) ? blocksOf(cell.content) : [])),
      )
    : [];

/** The blocks inside a block in document order: its table cells' blocks, then its children. */
export const innerBlocks = (block: DescriptionBlock): DescriptionBlock[] => [...blockTableRows(block.content).flat(2), ...blocksOf(block.children)];

/** Covers inline content, file-based blocks, table cells and children. */
export const textFromBlock = (block: DescriptionBlock): string => {
  const { content } = block;

  // Media blocks and link cards carry no inline content; the file name or the link's title stands in.
  const name = block.type === linkCardBlockType ? block.props?.title : mediaBlockTypes.has(block.type) ? block.props?.name : '';
  const text = (Array.isArray(content) ? inlineContentText(content) : '') || (typeof name === 'string' ? name : '');

  return [text, ...innerBlocks(block).map(textFromBlock)].filter(Boolean).join(' ').trim();
};

const getSearchableTextFromInlineContent = (content: DescriptionInline[]): string =>
  collapseWhitespace(
    content
      .map((inline) => {
        const href = typeof inline.href === 'string' ? searchableTextFromUrl(inline.href) : '';
        return [inlineText(inline), href].filter(Boolean).join(' ');
      })
      .join(' '),
  );

/** `textFromBlock` plus terms from link and media URLs. */
export const searchableTextFromBlock = (block: DescriptionBlock): string => {
  const { content, props } = block;
  const parts: string[] = [];

  if (Array.isArray(content)) parts.push(getSearchableTextFromInlineContent(content));

  if (holdsAttachment(block.type) && props) {
    const name = block.type === linkCardBlockType ? props.title : props.name;
    if (typeof name === 'string') parts.push(name);
    if (typeof props.url === 'string') parts.push(searchableTextFromUrl(props.url));
  }

  parts.push(...innerBlocks(block).map(searchableTextFromBlock));

  return parts
    .filter((text) => text.trim().length > 0)
    .join(' ')
    .trim();
};

/** `searchableTextFromBlock` of every block, joined by spaces. */
export const searchableTextFromBlocks = (blocks: DescriptionBlock[]): string => blocks.map(searchableTextFromBlock).filter(Boolean).join(' ').trim();

/**
 * Blocks of a stored description; null for an absent, HTML or malformed body.
 * Its entries are cast unchecked: the media check has to walk a node of any shape, and each reader tolerates one.
 */
export const parseBlocks = (description: string | null | undefined): DescriptionBlock[] | null => {
  if (!description) return null;
  const parsed = parseJson(description);
  return Array.isArray(parsed) ? (parsed as DescriptionBlock[]) : null;
};

/**
 * A block table's content with each cell's blocks replaced by `map`'s; undefined for any other content.
 * Parsed JSON: a row or a cell of another shape stays as it is, and a cell's content that is no list is read as no blocks.
 */
export const mappedTableCells = (content: unknown, map: (blocks: DescriptionBlock[]) => unknown[]): DescriptionBlock['content'] | undefined =>
  isRecord(content) && content.type === 'blockTableContent' && Array.isArray(content.rows)
    ? {
        ...content,
        type: 'blockTableContent',
        rows: content.rows.map((row) =>
          isRecord(row) && Array.isArray(row.cells)
            ? { ...row, cells: row.cells.map((cell) => (isRecord(cell) ? { ...cell, content: map(blocksOf(cell.content)) } : cell)) }
            : row,
        ),
      }
    : undefined;

/** The block with fresh ids down its table cells and children: every document starts from the same `initialBlockId`. */
export const rekeyBlock = (block: DescriptionBlock): DescriptionBlock & { id: string } => {
  const content = mappedTableCells(block.content, (blocks) => blocks.map(rekeyBlock));
  return {
    ...block,
    id: crypto.randomUUID(),
    ...(content && { content }),
    ...(Array.isArray(block.children) && { children: block.children.map(rekeyBlock) }),
  };
};

/** Plain text of a stored description; null when the input holds no blocks. */
export const textFromDocument = (description: string | null | undefined): string | null => {
  const blocks = parseBlocks(description);
  return blocks ? blocks.map(textFromBlock).filter(Boolean).join(' ') : null;
};

/** A block's own inline text, children excluded; runs join without a space: a style change may fall mid-word. */
export const inlineTextFromBlock = (block: { content?: unknown } | undefined): string =>
  block && Array.isArray(block.content) ? block.content.map(inlineText).join('').trim() : '';

/** Block 0's inline text, of any block type; empty when block 0 has none or the input holds no blocks. */
export const titleFromDocument = (description: string | null | undefined): string => inlineTextFromBlock(parseBlocks(description)?.[0]);
