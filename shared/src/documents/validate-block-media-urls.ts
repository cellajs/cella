// review:unreviewed

import { isRecord } from '../utils/as-record.ts';
import { type MediaRefContext, parseMediaRef } from './media-ref.ts';
import { blockTableRows, linkCardBlockType, mediaBlockTypes } from './text-from-block.ts';

/** A blank `url` means no file yet; a non-string fails because a renderer would coerce it to a URL. */
const isAcceptedMediaUrl = (url: unknown, ctx: MediaRefContext): boolean =>
  url === undefined || url === '' || (typeof url === 'string' && parseMediaRef(url, ctx).kind !== 'invalid');

/** A link card's text caps, in characters: the API cuts what it reads at them, and a stored card holds no more. The title becomes the row's `name`. */
export const linkCardTextMax = { title: 255, description: 1000 } as const;

/** True for an http or https `url` without sign-in details; a link card renders any other URL as plain text. */
export const isLinkCardUrl = (url: unknown): url is string => {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const { protocol, username, password } = new URL(url);
  return (protocol === 'https:' || protocol === 'http:') && !username && !password;
};

/** The site a card identifies: the hostname of `url` without `www.`, never the page's own name for its site, which may claim any site. */
export const linkHostname = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/**
 * True for an https player on the default port at the page's host or below it (`player.vimeo.com` for `vimeo.com`).
 * The frame then shows the site the card identifies, never one a page points to.
 */
export const isPlayerOfPage = (playerUrl: unknown, pageUrl: string): playerUrl is string => {
  if (typeof playerUrl !== 'string' || !URL.canParse(playerUrl) || !URL.canParse(pageUrl)) return false;
  const player = new URL(playerUrl);
  const site = linkHostname(pageUrl);
  const onSite = player.hostname === site || player.hostname.endsWith(`.${site}`);
  return player.protocol === 'https:' && !player.username && !player.password && !player.port && onSite;
};

/** True when a card's `playerUrl` is the player of a video page, on that page's site: the one player a card may load. */
export const isCardPlayer = (card: { kind?: unknown; url?: unknown; playerUrl?: unknown }): boolean =>
  card.kind === 'video' && typeof card.url === 'string' && isPlayerOfPage(card.playerUrl, card.url);

/** Control characters and the marks that turn text direction: a title could reverse to read as another site. */
const hiddenCharacterPattern = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** A page's text as a card shows it: one line, no control or direction characters, at most `max` characters. */
export const plainLinkText = (text: string, max: number) => text.replace(/\s+/g, ' ').replace(hiddenCharacterPattern, '').trim().slice(0, max);

/** The props a link card render shows or loads. */
const linkCardRefKeys = ['url', 'title', 'image', 'icon', 'playerUrl'] as const;

const isAssetRef = (ref: unknown): ref is string => typeof ref === 'string' && parseMediaRef(ref, {}).kind === 'asset';

const isBlank = (value: unknown) => value === undefined || value === '';

const asReported = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** The first link card prop value a render may not show, for reports; a blank `url` passes: the card shows nothing. */
const rejectedLinkCardValue = (props: unknown): string | undefined => {
  if (!isRecord(props)) return '[invalid props]';
  if (!isBlank(props.url) && !isLinkCardUrl(props.url)) return asReported(props.url);
  const external = [props.image, props.icon].find((ref) => !isBlank(ref) && !isAssetRef(ref));
  if (external !== undefined) return asReported(external);
  if (!isBlank(props.playerUrl) && !isCardPlayer(props)) return asReported(props.playerUrl);
  const { title } = props;
  if (!isBlank(title) && (typeof title !== 'string' || title.length > linkCardTextMax.title))
    return `[title over ${linkCardTextMax.title} characters]`;
  return undefined;
};

/**
 * A link card's props, safe to store and render: blank unless `url` is a link; a title, else the site; `image` and `icon`
 * only as assets; `playerUrl` only for a video card, on the page's site.
 */
export const safeLinkCardProps = (props: unknown): Record<string, unknown> & Record<(typeof linkCardRefKeys)[number], string> => {
  const input = isRecord(props) ? props : {};
  const url = typeof input.url === 'string' ? input.url : '';
  if (!isLinkCardUrl(url)) return { url: '', title: '', image: '', icon: '', playerUrl: '' };
  const title = typeof input.title === 'string' ? plainLinkText(input.title, linkCardTextMax.title) : '';
  return {
    ...input,
    url,
    title: title || linkHostname(url),
    image: isAssetRef(input.image) ? input.image : '',
    icon: isAssetRef(input.icon) ? input.icon : '',
    playerUrl: isCardPlayer(input) && typeof input.playerUrl === 'string' ? input.playerUrl : '',
  };
};

/** A node of a stored description, which is client input: any object. */
export interface DocumentNode {
  type?: unknown;
  props?: unknown;
  content?: unknown;
  children?: unknown;
}

/** The nodes every walk descends into, for a node of any type: each block table cell's blocks, then `children`. */
export const childNodes = (node: DocumentNode): unknown[] => [
  ...blockTableRows(node.content).flat(2),
  ...(Array.isArray(node.children) ? node.children : []),
];

/**
 * Whether a media block has non-object props or an invalid `url`.
 * Rejected by the validator, blanked by the relay, and dropped by the renderer.
 */
export const isRejectedMediaBlock = (node: DocumentNode, ctx: MediaRefContext): boolean =>
  typeof node.type === 'string' && mediaBlockTypes.has(node.type) && !(isRecord(node.props) && isAcceptedMediaUrl(node.props.url, ctx));

/** Rejected block and its reported URL value. */
interface RejectedMediaBlock {
  block: DocumentNode;
  url: string;
}

const reportedReference = (node: DocumentNode): string => {
  if (!isRecord(node.props)) return '[invalid props]';
  const { url } = node.props;
  return typeof url === 'string' ? url : JSON.stringify(url);
};

/** Rejected media blocks and link cards, depth-first; inline link hrefs are ignored because they require a click. */
export const findRejectedMediaBlocks = (blocks: unknown[], ctx: MediaRefContext): RejectedMediaBlock[] => {
  const rejected: RejectedMediaBlock[] = [];

  for (const node of blocks) {
    if (!isRecord(node)) continue;
    if (isRejectedMediaBlock(node, ctx)) rejected.push({ block: node, url: reportedReference(node) });
    const linkCardValue = node.type === linkCardBlockType ? rejectedLinkCardValue(node.props) : undefined;
    if (linkCardValue !== undefined) rejected.push({ block: node, url: linkCardValue });
    rejected.push(...findRejectedMediaBlocks(childNodes(node), ctx));
  }

  return rejected;
};

/** Blanks a rejected block's references in place. */
export const blankMediaReference = ({ block }: RejectedMediaBlock): void => {
  block.props = block.type === linkCardBlockType ? safeLinkCardProps(block.props) : { ...(isRecord(block.props) ? block.props : {}), url: '' };
};

/** Whether a description contains a rejected media block or link card. */
export const hasUntrustedMediaUrls = (blocks: unknown[], ctx: MediaRefContext): boolean => findRejectedMediaBlocks(blocks, ctx).length > 0;
