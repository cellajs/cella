// review:unreviewed

import { isRecord } from '../utils/as-record.ts';
import { parseMediaRef } from './media-ref.ts';

/** A link card's text caps, in characters: the API cuts what it reads at them, and a stored card holds no more. The title becomes the row's `name`. */
export const linkCardTextMax = { title: 255, description: 1000 } as const;

const isBlank = (value: unknown) => value === undefined || value === '';

const asReported = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

const isAssetRef = (ref: unknown): ref is string => typeof ref === 'string' && parseMediaRef(ref, {}).kind === 'asset';

/** True when a card's `playerUrl` is the player of a video page, on that page's site: the one player a card may load. */
export const isCardPlayer = (card: { kind?: unknown; url?: unknown; playerUrl?: unknown }): boolean =>
  card.kind === 'video' && typeof card.url === 'string' && isPlayerOfPage(card.playerUrl, card.url);

/** The first link card prop value a render may not show, for reports; a blank `url` passes: the card shows nothing. */
export function rejectedLinkCardValue(props: unknown): string | undefined {
  if (!isRecord(props)) return '[invalid props]';
  if (!isBlank(props.url) && !isLinkCardUrl(props.url)) return asReported(props.url);
  const external = [props.image, props.icon].find((ref) => !isBlank(ref) && !isAssetRef(ref));
  if (external !== undefined) return asReported(external);
  if (!isBlank(props.playerUrl) && !isCardPlayer(props)) return asReported(props.playerUrl);
  const { title } = props;
  if (!isBlank(title) && (typeof title !== 'string' || title.length > linkCardTextMax.title))
    return `[title over ${linkCardTextMax.title} characters]`;
  return undefined;
}

/** Control characters and the marks that turn text direction: a title could reverse to read as another site. */
const hiddenCharacterPattern = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** The props a link card render shows or loads. */
const linkCardRefKeys = ['url', 'title', 'image', 'icon', 'playerUrl'] as const;

/** A page's text as a card shows it: one line, no control or direction characters, at most `max` characters. */
export const plainLinkText = (text: string, max: number) => text.replace(/\s+/g, ' ').replace(hiddenCharacterPattern, '').trim().slice(0, max);

/** The site a card identifies: the hostname of `url` without `www.`, never the page's own name for its site, which may claim any site. */
export const linkHostname = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/**
 * A link card's props, safe to store and render: blank unless `url` is a link; a title, else the site; `image` and `icon`
 * only as assets; `playerUrl` only for a video card, on the page's site.
 */
export function safeLinkCardProps(props: unknown): Record<string, unknown> & Record<(typeof linkCardRefKeys)[number], string> {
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
}

/** True for an http or https `url` without sign-in details; a link card renders any other URL as plain text. */
export function isLinkCardUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const { protocol, username, password } = new URL(url);
  return (protocol === 'https:' || protocol === 'http:') && !username && !password;
}

/**
 * True for an https player on the default port at the page's host or below it (`player.vimeo.com` for `vimeo.com`).
 * The frame then shows the site the card identifies, never one a page points to.
 */
export function isPlayerOfPage(playerUrl: unknown, pageUrl: string): playerUrl is string {
  if (typeof playerUrl !== 'string' || !URL.canParse(playerUrl) || !URL.canParse(pageUrl)) return false;
  const player = new URL(playerUrl);
  const site = linkHostname(pageUrl);
  const onSite = player.hostname === site || player.hostname.endsWith(`.${site}`);
  return player.protocol === 'https:' && !player.username && !player.password && !player.port && onSite;
}
