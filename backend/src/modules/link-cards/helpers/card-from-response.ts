// review:unreviewed

import { isPlayerOfPage, linkHostname } from 'shared/documents/link-card';
import { AppError } from '#/core/app-error';
import type { GuardedResponse } from '#/lib/guarded-fetch';
import type { LinkImageKind } from '#/modules/link-cards/helpers/copy-link-images';
import { extractHead, type PageHead } from '#/modules/link-cards/helpers/extract-head';
import type { LinkCard } from '#/modules/link-cards/link-cards-schema';

/** A page's title and card before Transloadit copies its images, which it keys by their source URLs. */
export interface ResponseCard {
  title: string;
  card: Omit<LinkCard, LinkImageKind>;
  images: Record<LinkImageKind, string | null>;
}

/** A link whose response is unusable; the error, which logs keep, holds the hostname and the reason, never the URL. */
const linkUnavailable = (reason: string, url: string) =>
  new AppError(400, 'link_card_unavailable', 'info', { meta: { reason, hostname: new URL(url).hostname } });

const siteIcon = (url: string) => new URL('/favicon.ico', url).href;

/** A page that shows a reader without cookies no picture and no description: a sign-in, a bot check or an app shell. */
const saysLittle = (head: PageHead) => !head.image && !head.description;

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** A page behind a sign-in: the card takes nothing from the response, only the address and the site's icon. */
const signInCard = (url: string): ResponseCard => ({
  title: '',
  card: { url, kind: 'signIn', description: '', playerUrl: null },
  images: { image: null, icon: siteIcon(url) },
});

/**
 * What a card takes from the response to `url`. A page that asks for a sign-in (401, 403, or a page that says little on
 * another site) is a `signIn` card. A card keeps the address given, except past a redirect to another site (a short
 * link), and keeps the page's title only when the page also shows a picture or description and states more than its site.
 * @throws AppError 400 `link_card_unavailable` for any other status than 200, 401 or 403, or a response that is no HTML page.
 */
export function cardFromResponse(url: string, response: GuardedResponse): ResponseCard {
  if (response.status === 401 || response.status === 403) return signInCard(url);
  if (response.status !== 200) throw linkUnavailable(`status_${response.status}`, url);
  const contentType = response.headers.get('content-type') ?? '';
  if (!/html/i.test(contentType)) throw linkUnavailable('not_html', url);

  const head = extractHead(response.body, contentType, response.url);
  const movedSite = linkHostname(response.url) !== linkHostname(url);
  // A sign-in on another site responds 200 with a page of its own.
  if (movedSite && saysLittle(head)) return signInCard(url);
  // A hop on the same site, as Teams' launcher or Meet's browser check, is not the page the person linked.
  const cardUrl = movedSite ? response.url : url;
  const playerUrl = head.video && isPlayerOfPage(head.player, cardUrl) ? head.player : null;

  return {
    title: saysLittle(head) || saysOnlySite(head, cardUrl) ? '' : head.title,
    card: { url: cardUrl, kind: head.video ? 'video' : 'page', description: head.description, playerUrl },
    images: { image: head.image, icon: head.icon ?? siteIcon(response.url) },
  };
}

/** True for a title of only the site's own words, as "- YouTube" on youtube.com or "Meet" on meet.google.com. */
function saysOnlySite(head: PageHead, url: string) {
  const site = new Set([...words(new URL(url).hostname), ...words(head.siteName)]);
  return words(head.title).every((word) => site.has(word));
}
