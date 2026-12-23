// review:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { guardedFetch } from '#/lib/guarded-fetch';
import { copyLinkImages, type LinkImageKind, TransloaditError } from '#/lib/transloadit';
import { TTLCache } from '#/lib/ttl-cache';
import { cardFromResponse } from '#/modules/link-cards/helpers/card-from-response';
import type { LinkCardResponse } from '#/modules/link-cards/link-cards-schema';
import { log } from '#/utils/logger';

/** Keyed by tenant and URL: no tenant learns a card, or how fast one comes, from another tenant's cache. */
const cards = new TTLCache<LinkCardResponse>({ maxEntries: 2000, defaultTtlMs: 60 * 60 * 1000 });
const failures = new TTLCache<AppError>({ maxEntries: 2000, defaultTtlMs: 5 * 60 * 1000 });

/** Time Transloadit gets to copy the picture and icon; one not copied within it stays null. */
const imagesBudgetMs = 12_000;

/** Reading stops at `</head>` or here: a video site's head can end past 800 KB, behind its inline scripts. */
const pageMaxBytes = 2 * 1024 * 1024;

/** Redirects a link may take: a short link, then the canonical address, then a consent or locale hop. */
const maxRedirects = 5;

const copyImages = (urls: Record<LinkImageKind, string | null>, organizationId: string) =>
  copyLinkImages(urls, organizationId, AbortSignal.timeout(imagesBudgetMs)).catch((err: unknown) => {
    log.warn('Link card images not copied', { code: err instanceof TransloaditError ? err.code : 'unknown' });
    return { image: null, icon: null };
  });

/** Reads the page with the app's bot `User-Agent` and no cookie or referrer, then has Transloadit copy its images. */
const readCard = async (url: string, organizationId: string): Promise<LinkCardResponse> => {
  const headers = { Accept: 'text/html,application/xhtml+xml', 'User-Agent': `${appConfig.slug}-bot/1.0 (+${appConfig.frontendUrl})` };
  const response = await guardedFetch(url, { headers, maxBytes: pageMaxBytes, maxRedirects, readUntil: '</head>' });
  const { title, card, images } = cardFromResponse(url, response);
  return { title, card: { ...card, ...(await copyImages(images, organizationId)) } };
};

/**
 * A page's card, cached per tenant or read now; reads of one tenant and URL at once share one, except on refresh.
 * @param url A URL the request schema accepted.
 * @param ids The request's tenant, whose cache answers, and organization, whose folder a read copies its images into.
 * @param refresh Reads the page again past a cached card or failure, and caches the new response.
 * @throws AppError 400 `link_card_unavailable` or what `guardedFetch` throws, the same for five minutes.
 */
export const resolveCard = async (url: string, ids: { tenantId: string; organizationId: string }, refresh = false): Promise<LinkCardResponse> => {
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
