// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { isPlayerOfPage } from 'shared/documents/validate-block-media-urls';
import { AppError } from '#/core/error';
import { copyLinkImages, isTransloaditConfigured, TransloaditError } from '#/lib/transloadit';
import { TTLCache } from '#/lib/ttl-cache';
import { extractHead } from '#/modules/link-cards/helpers/extract-head';
import { fetchLink, linkUnavailable } from '#/modules/link-cards/helpers/fetch-link';
import type { linkCardSchema } from '#/modules/link-cards/link-cards-schema';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

type LinkCard = z.infer<typeof linkCardSchema>;

/** Keyed by tenant and URL: no tenant learns a card, or how fast one comes, from another tenant's cache. */
const cards = new TTLCache<LinkCard>({ maxEntries: 2000, defaultTtlMs: 60 * 60 * 1000 });
const failures = new TTLCache<AppError>({ maxEntries: 2000, defaultTtlMs: 5 * 60 * 1000 });

/** Time Transloadit gets to copy the picture and icon; one not copied within it stays null. */
const imagesBudgetMs = 12_000;

/** Reading stops at `</head>` or here: a video site's head can end past 800 KB, behind its inline scripts. */
const pageMaxBytes = 2 * 1024 * 1024;

const copyImages = async (urls: { image: string | null; icon: string }, organizationId: string) => {
  if (!isTransloaditConfigured()) return {};
  return copyLinkImages(urls, organizationId, AbortSignal.timeout(imagesBudgetMs)).catch((err: unknown) => {
    log.warn('Link card images not copied', { code: err instanceof TransloaditError ? err.code : 'unknown' });
    return {};
  });
};

const readCard = async (url: string, organizationId: string): Promise<LinkCard> => {
  const page = await fetchLink(url, { accept: 'text/html,application/xhtml+xml', maxBytes: pageMaxBytes, readUntil: '</head>' });
  const contentType = page.headers.get('content-type') ?? '';
  if (!/html/i.test(contentType)) throw linkUnavailable('not_html', url);

  const head = extractHead(page.body, contentType, page.url);
  const copies = await copyImages({ image: head.image, icon: head.icon ?? new URL('/favicon.ico', page.url).href }, organizationId);

  return {
    url: page.url,
    type: head.type,
    title: head.title,
    description: head.description,
    publisher: head.siteName || new URL(page.url).hostname,
    image: copies.image ?? null,
    icon: copies.icon ?? null,
    playerUrl: head.type === 'video' && isPlayerOfPage(head.player, page.url) ? head.player : null,
    fetchedAt: getIsoDate(),
  };
};

/**
 * A page's card, cached per tenant or read now; reads of one tenant and URL at once share one, except on refresh.
 * @param url A URL the request schema accepted.
 * @param ids The request's tenant, whose cache answers, and organization, whose folder a read copies its images into.
 * @param refresh Reads the page again past a cached card or failure, and caches the new answer.
 * @throws AppError 400 `link_card_unavailable` or what `guardedFetch` throws, the same for five minutes.
 */
export const resolveCard = async (url: string, ids: { tenantId: string; organizationId: string }, refresh = false): Promise<LinkCard> => {
  const target = new URL(url);
  target.hash = '';
  const href = target.href;
  const key = `${ids.tenantId}|${href}`;

  if (!refresh) {
    const cached = cards.get(key);
    if (cached) return cached;
    const failure = failures.get(key);
    if (failure) throw failure;
  }

  try {
    const card = refresh ? await readCard(href, ids.organizationId) : await cards.load(key, () => readCard(href, ids.organizationId));
    if (refresh) cards.set(key, card);
    return card;
  } catch (err) {
    if (err instanceof AppError) failures.set(key, err);
    throw err;
  }
};
