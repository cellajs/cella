// review:unreviewed

import { isRecord } from '../utils/as-record.ts';
import { isUuid } from '../utils/entity-id.ts';
import { maxWalkedBlockLevels, titleMaxLength } from './document-limits.ts';
import {
  attachmentIdOf,
  type DescriptionBlock,
  holdsAttachment,
  inlineTextFromBlock,
  innerBlocks,
  parseBlocks,
  searchableTextFromBlocks,
} from './text-from-block.ts';

export interface DescriptionCounts {
  /** True when a top-level block beside the summary's holds more than a file or a blank line. */
  expandable: boolean;
  checkboxCount: number;
  checkedCount: number;
  attachmentCount: number;
  /** Attachment entity ids referenced by media blocks (unique, document order). */
  attachments: string[];
}

const emptyDescriptionCounts = (): DescriptionCounts => ({
  expandable: false,
  checkboxCount: 0,
  checkedCount: 0,
  attachmentCount: 0,
  attachments: [],
});

const isMediaOrBlankLine = (block: DescriptionBlock) =>
  !block.children?.length &&
  (holdsAttachment(block.type) || (block.type !== 'checklistItem' && Array.isArray(block.content) && !inlineTextFromBlock(block)));

/** Everything the app derives from one stored description. */
export interface DerivedDescription {
  /** The title: block 0's inline text (`titleFromDocument`) cut to `titleMaxLength`, empty when block 0 has none. */
  name: string;
  /** Search text of every block, URL terms included, at most 900 characters: enough for a list filter. */
  keywords: string;
  /** The `findSummarySource` block as a one-block description, rendered at view time; empty without a source block. */
  summary: string;
  /** Plain-text length of the summary block, 0 without one. */
  summaryLength: number;
  /** Attachment entity ids referenced by media blocks (unique, document order), as in `counts`. */
  attachments: string[];
  /** Mentioned user ids (unique, document order): mention nodes at any depth, then HTML mention spans. */
  mentions: string[];
  counts: DescriptionCounts;
  /** The parsed blocks; empty when the body holds no blocks. */
  blocks: DescriptionBlock[];
}

/** Postgres text cannot hold a NUL character: the stored body escapes it, a derived column drops it. */
const withoutNul = (text: string) => text.replaceAll('\u0000', '');

/** The span the editor renders around a mention in an HTML body. */
const htmlMentionPattern = /data-mention-id=["']([0-9a-f-]{36})["']/gi;

const keywordsMaxLength = 900;

const emptySummary = () => ({ summary: '', summaryLength: 0 });

/**
 * Never throws: a malformed description must not fail the write that stores it.
 * Mention ids come from the body itself: the caller decides who may be told about them.
 */
export function deriveDescription(description: string | null | undefined): DerivedDescription {
  const blocks = parseBlocks(description) ?? [];

  const name = attempt(
    () => withoutNul(inlineTextFromBlock(blocks[0])).slice(0, titleMaxLength).trim(),
    () => '',
  );
  const keywords = attempt(
    () =>
      withoutNul(searchableTextFromBlocks(blocks))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, keywordsMaxLength)
        .replace(/[\ud800-\udbff]$/, ''),
    () => '',
  );
  const { summary, summaryLength } = attempt(() => {
    const found = findSummarySource(blocks);
    return isRecord(found.source) ? { summary: JSON.stringify([found.source]), summaryLength: found.summaryLength } : emptySummary();
  }, emptySummary);
  const counts = attempt(() => countDescriptionBlocks(blocks), emptyDescriptionCounts);

  const mentions = new Set<string>();
  attempt(
    () => collectMentionNodes(blocks, mentions),
    () => mentions.clear(),
  );
  if (description) {
    for (const match of description.matchAll(htmlMentionPattern)) {
      const id = match[1];
      if (id && isUuid(id)) mentions.add(id.toLowerCase());
    }
  }

  return { name, keywords, summary, summaryLength, attachments: counts.attachments, mentions: [...mentions], counts, blocks };
}

function attempt<T>(derive: () => T, empty: () => T): T {
  try {
    return derive();
  } catch {
    return empty();
  }
}

function collectMentionNodes(node: unknown, into: Set<string>): void {
  if (Array.isArray(node)) {
    for (const child of node) collectMentionNodes(child, into);
    return;
  }
  if (!isRecord(node)) return;

  if (node.type === 'mention' && isRecord(node.props)) {
    const id = node.props.id;
    // Lowercased to match the database; a non-UUID id is a malformed or hand-written payload and is dropped.
    if (typeof id === 'string' && isUuid(id)) into.add(id.toLowerCase());
  }

  for (const value of Object.values(node)) {
    if (Array.isArray(value) || isRecord(value)) collectMentionNodes(value, into);
  }
}

/** `attachmentCount` counts every media block and link card with a reference; `attachments` collects only attachment ids. */
export function countDescriptionBlocks(blocks: DescriptionBlock[]): DescriptionCounts {
  const counts = emptyDescriptionCounts();
  const source = attempt(
    () => findSummarySource(blocks).source,
    () => blocks[0],
  );
  counts.expandable = blocks.some((block) => block !== source && isRecord(block) && !isMediaOrBlankLine(block));
  const seen = new Set<string>();

  const walk = (items: DescriptionBlock[], depth: number) => {
    for (const block of items) {
      // Parsed JSON: an entry may be anything
      if (!isRecord(block)) continue;
      if (block.type === 'checklistItem') {
        counts.checkboxCount++;
        if (block.props?.checked) counts.checkedCount++;
      }
      if (holdsAttachment(block.type) && block.props) {
        const url = block.props.url;
        if (typeof url === 'string' && url.trim().length > 0) counts.attachmentCount++;
        const attachmentId = attachmentIdOf(block.props);
        if (attachmentId && !seen.has(attachmentId)) {
          seen.add(attachmentId);
          counts.attachments.push(attachmentId);
        }
      }
      if (depth < maxWalkedBlockLevels) walk(innerBlocks(block), depth + 1);
    }
  };
  walk(blocks, 0);
  return counts;
}

/** The first non-checklist block with text, else the first block, with its plain-text length. */
export function findSummarySource<B extends DescriptionBlock>(blocks: B[]): { source: B | undefined; summaryLength: number } {
  const source =
    blocks.find(
      ({ type, content }) =>
        type !== 'checklistItem' && Array.isArray(content) && content.some(({ text }) => typeof text === 'string' && text.trim().length > 0),
    ) || blocks[0];

  const content = source?.content;
  const summaryLength = Array.isArray(content) ? content.reduce((len, { text }) => len + (typeof text === 'string' ? text.length : 0), 0) : 0;

  return { source, summaryLength };
}
