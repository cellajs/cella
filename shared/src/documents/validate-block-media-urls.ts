// review:unreviewed

import { isRecord } from '../utils/as-record.ts';
import { rejectedLinkCardValue, safeLinkCardProps } from './link-card.ts';
import { type MediaRefContext, parseMediaRef } from './media-ref.ts';
import { blockTableRows, linkCardBlockType, mediaBlockTypes } from './text-from-block.ts';

/** A blank `url` means no file yet; a non-string fails because a renderer would coerce it to a URL. */
const isAcceptedMediaUrl = (url: unknown, ctx: MediaRefContext): boolean =>
  url === undefined || url === '' || (typeof url === 'string' && parseMediaRef(url, ctx).kind !== 'invalid');

/** Whether a description contains a rejected media block or link card. */
export const hasUntrustedMediaUrls = (blocks: unknown[], ctx: MediaRefContext): boolean => findRejectedMediaBlocks(blocks, ctx).length > 0;

/** A node of a stored description, which is client input: any object. */
export interface DocumentNode {
  type?: unknown;
  props?: unknown;
  content?: unknown;
  children?: unknown;
}

/** Rejected block and its reported URL value. */
interface RejectedMediaBlock {
  block: DocumentNode;
  url: string;
}

/**
 * Whether a media block has non-object props or an invalid `url`.
 * Rejected by the validator, blanked by the relay, and dropped by the renderer.
 */
export const isRejectedMediaBlock = (node: DocumentNode, ctx: MediaRefContext): boolean =>
  typeof node.type === 'string' && mediaBlockTypes.has(node.type) && !(isRecord(node.props) && isAcceptedMediaUrl(node.props.url, ctx));

/** The nodes every walk descends into, for a node of any type: each block table cell's blocks, then `children`. */
export const childNodes = (node: DocumentNode): unknown[] => [
  ...blockTableRows(node.content).flat(2),
  ...(Array.isArray(node.children) ? node.children : []),
];

/** Rejected media blocks and link cards, depth-first; inline link hrefs are ignored because they require a click. */
export function findRejectedMediaBlocks(blocks: unknown[], ctx: MediaRefContext): RejectedMediaBlock[] {
  const rejected: RejectedMediaBlock[] = [];

  for (const node of blocks) {
    if (!isRecord(node)) continue;
    if (isRejectedMediaBlock(node, ctx)) rejected.push({ block: node, url: reportedReference(node) });
    const linkCardValue = node.type === linkCardBlockType ? rejectedLinkCardValue(node.props) : undefined;
    if (linkCardValue !== undefined) rejected.push({ block: node, url: linkCardValue });
    rejected.push(...findRejectedMediaBlocks(childNodes(node), ctx));
  }

  return rejected;
}

function reportedReference(node: DocumentNode): string {
  if (!isRecord(node.props)) return '[invalid props]';
  const { url } = node.props;
  return typeof url === 'string' ? url : JSON.stringify(url);
}

/** Blanks a rejected block's references in place. */
export function blankMediaReference({ block }: RejectedMediaBlock): void {
  block.props = block.type === linkCardBlockType ? safeLinkCardProps(block.props) : { ...(isRecord(block.props) ? block.props : {}), url: '' };
}
