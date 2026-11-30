import { isRecord } from './as-record.ts';
import { type MediaRefContext, parseMediaRef } from './media-ref.ts';
import { mediaBlockTypes } from './text-from-block.ts';

/** The type of `linkCardConfig`, spelled out: the block configs import BlockNote, which this module stays without. */
const linkCardType = 'linkCard';

/**
 * Whether a media block's `url` prop may be stored and rendered: absent or blank (no file yet), or a string the media
 * grammar accepts. A non-string never passes, since a renderer would coerce it to a URL.
 */
const isAcceptedMediaUrl = (url: unknown, ctx: MediaRefContext): boolean =>
  url === undefined || url === '' || (typeof url === 'string' && parseMediaRef(url, ctx).kind !== 'invalid');

/** A link card's text caps, in characters: the API cuts what it reads at them, and a stored card holds no more. */
export const linkCardTextMax = { title: 300, description: 1000, publisher: 200 } as const;

/** Whether a link card may link to `url`: http or https, without sign-in details. A card with any other renders it as plain text. */
export const isLinkCardUrl = (url: unknown): url is string => {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const { protocol, username, password } = new URL(url);
  return (protocol === 'https:' || protocol === 'http:') && !username && !password;
};

/** The props a render shows or loads, each a string once safe. */
const linkCardRefKeys = ['url', 'title', 'description', 'publisher', 'image', 'icon'] as const;

const isAssetRef = (ref: unknown): ref is string => typeof ref === 'string' && parseMediaRef(ref, {}).kind === 'asset';

const isBlank = (value: unknown) => value === undefined || value === '';

const asReported = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/**
 * The first value of a link card's props a render may not show, for reports: a url that is no link, an image or icon
 * that is no asset, text past its cap. Undefined when there is none; a blank url makes a card that shows nothing.
 */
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

/**
 * A link card's props as they may be stored and rendered: `image` and `icon` blank unless an asset URL, text cut at
 * `linkCardTextMax`. A card whose `url` is no link holds nothing.
 */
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

/** A node of a stored document, which is client input: any object, whatever its `type`, `props` or `children`. */
export type DocumentNode = { type?: unknown; props?: unknown; children?: unknown };

/** Whether a list item of a stored document is a node; every walk skips one that is not. */
export const isDocumentNode = (value: unknown): value is DocumentNode => isRecord(value);

/** The nodes every walk descends into: `children` when it is a list, whatever the node's own type. */
export const childNodes = (node: DocumentNode): unknown[] => (Array.isArray(node.children) ? node.children : []);

/**
 * Whether a node is a media block (image, video, audio, file) that may not render: its props is not an object, or its
 * `url` is one the media grammar refuses for the document's organization. The validator refuses such a block, the relay
 * blanks it and the renderer drops it.
 */
export const isRefusedMediaBlock = (node: DocumentNode, ctx: MediaRefContext): boolean =>
  typeof node.type === 'string' && mediaBlockTypes.has(node.type) && !(isRecord(node.props) && isAcceptedMediaUrl(node.props.url, ctx));

/** A refused media block, to blank in place with {@link blankMediaReference}, and its reference for reports. */
interface RefusedMediaBlock {
  block: DocumentNode;
  url: string;
}

const reportedReference = (node: DocumentNode): string => {
  if (!isRecord(node.props)) return '[invalid props]';
  const { url } = node.props;
  return typeof url === 'string' ? url : JSON.stringify(url);
};

/**
 * Media blocks, which load their `url` when rendered, that {@link isRefusedMediaBlock} refuses, and link cards that hold
 * a value a render may not show, depth-first through the children of every node. Inline link hrefs are left alone
 * because they need a click.
 */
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

/**
 * Blanks a refused block's references in place: a media block's blank `url` holds none, and a link card keeps its
 * {@link safeLinkCardProps}. Props that were no object become one.
 */
export const blankMediaReference = ({ block }: RefusedMediaBlock): void => {
  block.props = block.type === linkCardType ? safeLinkCardProps(block.props) : { ...(isRecord(block.props) ? block.props : {}), url: '' };
};

type ValidationResult = { valid: true } | { valid: false; invalidUrls: string[] };

/** The refused media references of a document, or `valid` when there are none. */
export const validateBlockMediaUrls = (blocks: unknown[], ctx: MediaRefContext): ValidationResult => {
  const invalidUrls = findRefusedMediaBlocks(blocks, ctx).map(({ url }) => url);
  return invalidUrls.length === 0 ? { valid: true } : { valid: false, invalidUrls };
};

/** Whether any media block of a document holds a reference the grammar refuses. */
export const hasUntrustedMediaUrls = (blocks: unknown[], ctx: MediaRefContext): boolean => findRefusedMediaBlocks(blocks, ctx).length > 0;
