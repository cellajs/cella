// review:unreviewed

import { isRecord } from '../utils/as-record.ts';
import { isUuid } from '../utils/entity-id.ts';
import { parseJson } from '../utils/parse-json.ts';

/** Block types that hold one file: its reference in the `url` prop, its file name in `name`. */
const mediaBlockTypeNames = ['audio', 'video', 'image', 'file'] as const;

export type MediaBlockType = (typeof mediaBlockTypeNames)[number];

export const mediaBlockTypes: ReadonlySet<string> = new Set(mediaBlockTypeNames);

/** The type of `linkCardConfig`, copied: importing the block configs would pull BlockNote into this module. */
export const linkCardBlockType = 'linkCard';

/** Whether a block of this type names an attachment row: a file's, or a link's. */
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
  content?: DescriptionInline[] | { type: 'tableContent'; rows: { cells: unknown[] }[] };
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

/** Every cell's inline content, row by row; empty for non-table content and for a cell in the older array form. */
const tableCellContents = (content: Exclude<DescriptionBlock['content'], unknown[]>): DescriptionInline[][] =>
  content?.type === 'tableContent' && Array.isArray(content.rows)
    ? content.rows.flatMap((row) => row.cells.map((cell) => (isRecord(cell) && Array.isArray(cell.content) ? cell.content : [])))
    : [];

const contentText = (content: DescriptionBlock['content']): string =>
  Array.isArray(content) ? inlineContentText(content) : collapseWhitespace(tableCellContents(content).map(inlineContentText).join(' '));

/** Covers inline content, table content, file-based blocks and children. */
export const textFromBlock = (block: DescriptionBlock): string => {
  const { content, children } = block;

  // Media blocks and link cards carry no inline content; the file name or the link's title stands in.
  const name = block.type === linkCardBlockType ? block.props?.title : mediaBlockTypes.has(block.type) ? block.props?.name : '';
  let text = contentText(content) || (typeof name === 'string' ? name : '');

  if (Array.isArray(children)) {
    const childrenText = children.map(textFromBlock).filter(Boolean).join(' ');
    if (childrenText) text += (text ? ' ' : '') + childrenText;
  }

  return text.trim();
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
  const { content, children, props } = block;
  const parts: string[] = [];

  if (Array.isArray(content)) parts.push(getSearchableTextFromInlineContent(content));
  else parts.push(tableCellContents(content).map(getSearchableTextFromInlineContent).filter(Boolean).join(' '));

  if (holdsAttachment(block.type) && props) {
    const name = block.type === linkCardBlockType ? props.title : props.name;
    if (typeof name === 'string') parts.push(name);
    if (typeof props.url === 'string') parts.push(searchableTextFromUrl(props.url));
  }

  if (Array.isArray(children)) parts.push(...children.map(searchableTextFromBlock));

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

/** The block with fresh ids down its children: every document starts from the same `initialBlockId`. */
export const rekeyBlock = (block: DescriptionBlock): DescriptionBlock & { id: string } => ({
  ...block,
  id: crypto.randomUUID(),
  ...(Array.isArray(block.children) && { children: block.children.map(rekeyBlock) }),
});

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
