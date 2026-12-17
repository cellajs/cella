// review:unreviewed

import { isRecord } from '../utils/as-record.ts';
import { type MediaRefContext, parseMediaRef } from './media-ref.ts';
import { mediaBlockTypes } from './text-from-block.ts';

/** The type of `linkCardConfig`, copied: importing the block configs would pull BlockNote into this module. */
const linkCardType = 'linkCard';

/** A blank `url` means no file yet; a non-string fails because a renderer would coerce it to a URL. */
const isAcceptedMediaUrl = (url: unknown, ctx: MediaRefContext): boolean =>
  url === undefined || url === '' || (typeof url === 'string' && parseMediaRef(url, ctx).kind !== 'invalid');

/** A link card's text caps, in characters: the API cuts what it reads at them, and a stored card holds no more. */
export const linkCardTextMax = { title: 300, description: 1000, publisher: 200 } as const;

/** True for an http or https `url` without sign-in details; a link card renders any other URL as plain text. */
export const isLinkCardUrl = (url: unknown): url is string => {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const { protocol, username, password } = new URL(url);
  return (protocol === 'https:' || protocol === 'http:') && !username && !password;
};

/** The props a link card render shows or loads. */
const linkCardRefKeys = ['url', 'title', 'description', 'publisher', 'image', 'icon'] as const;

const isAssetRef = (ref: unknown): ref is string => typeof ref === 'string' && parseMediaRef(ref, {}).kind === 'asset';

const isBlank = (value: unknown) => value === undefined || value === '';

const asReported = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** The first link card prop value a render may not show, for reports; a blank `url` passes: the card shows nothing. */
const refusedLinkCardValue = (props: unknown): string | undefined => {
  if (!isRecord(props)) return '[invalid props]';
  if (!isBlank(props.url) && !isLinkCardUrl(props.url)) return asReported(props.url);
  const external = [props.image, props.icon].find((ref) => !isBlank(ref) && !isAssetRef(ref));
  if (external !== undefined) return asReported(external);
  for (const [key, max] of Object.entries(linkCardTextMax)) {
    const text = props[key];
    if (!isBlank(text) && (typeof text !== 'string' || text.length > max)) return `[${key} over ${max} characters]`;
  }
  return undefined;
};

/** A link card's props, safe to store and render: blank unless `url` is a link; `image` and `icon` only as assets. */
export const safeLinkCardProps = (props: unknown): Record<string, unknown> & Record<(typeof linkCardRefKeys)[number], string> => {
  const input = isRecord(props) ? props : {};
  const url = typeof input.url === 'string' ? input.url : '';
  if (!isLinkCardUrl(url)) return { url: '', title: '', description: '', publisher: '', image: '', icon: '' };
  const text = (key: keyof typeof linkCardTextMax) => {
    const value = input[key];
    return typeof value === 'string' ? value.slice(0, linkCardTextMax[key]) : '';
  };
  return {
    ...input,
    url,
    title: text('title'),
    description: text('description'),
    publisher: text('publisher'),
    image: isAssetRef(input.image) ? input.image : '',
    icon: isAssetRef(input.icon) ? input.icon : '',
  };
};

/** A node of a stored description, which is client input: any object. */
export interface DocumentNode {
  type?: unknown;
  props?: unknown;
  children?: unknown;
}

/** Whether a list item of a stored description is a node; every walk skips an item that is not. */
export const isDocumentNode = (value: unknown): value is DocumentNode => isRecord(value);

/** The nodes every walk descends into: `children` when it is an array, for a node of any type. */
export const childNodes = (node: DocumentNode): unknown[] => (Array.isArray(node.children) ? node.children : []);

/**
 * Whether a node is a media block that may not render: its props is no object or its `url` fails the media grammar.
 * The validator refuses such a block, the relay blanks it and the renderer drops it.
 */
export const isRefusedMediaBlock = (node: DocumentNode, ctx: MediaRefContext): boolean =>
  typeof node.type === 'string' && mediaBlockTypes.has(node.type) && !(isRecord(node.props) && isAcceptedMediaUrl(node.props.url, ctx));

/** A refused block; `url` holds the refused value as reports show it. */
interface RefusedMediaBlock {
  block: DocumentNode;
  url: string;
}

const reportedReference = (node: DocumentNode): string => {
  if (!isRecord(node.props)) return '[invalid props]';
  const { url } = node.props;
  return typeof url === 'string' ? url : JSON.stringify(url);
};

/** Refused media blocks and link cards, depth-first; inline link hrefs are left alone because they need a click. */
export const findRefusedMediaBlocks = (blocks: unknown[], ctx: MediaRefContext): RefusedMediaBlock[] => {
  const refused: RefusedMediaBlock[] = [];

  for (const node of blocks) {
    if (!isDocumentNode(node)) continue;
    if (isRefusedMediaBlock(node, ctx)) refused.push({ block: node, url: reportedReference(node) });
    const linkCardValue = node.type === linkCardType ? refusedLinkCardValue(node.props) : undefined;
    if (linkCardValue !== undefined) refused.push({ block: node, url: linkCardValue });
    refused.push(...findRefusedMediaBlocks(childNodes(node), ctx));
  }

  return refused;
};

/** Blanks a refused block's references in place. */
export const blankMediaReference = ({ block }: RefusedMediaBlock): void => {
  block.props = block.type === linkCardType ? safeLinkCardProps(block.props) : { ...(isRecord(block.props) ? block.props : {}), url: '' };
};

/** Whether a description holds a refused media block or link card. */
export const hasUntrustedMediaUrls = (blocks: unknown[], ctx: MediaRefContext): boolean => findRefusedMediaBlocks(blocks, ctx).length > 0;
