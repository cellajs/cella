// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/error';
import { isObjectStorageConfigured } from '#/lib/object-storage';
import { TTLCache } from '#/lib/ttl-cache';
import { extractHead } from '#/modules/link-cards/helpers/extract-head';
import { fetchLink, linkUnavailable } from '#/modules/link-cards/helpers/fetch-link';
import type { linkCardSchema } from '#/modules/link-cards/link-cards-schema';
import { importImage } from '#/modules/link-cards/operations/import-image';
import { getIsoDate } from '#/utils/iso-date';

type LinkCard = z.infer<typeof linkCardSchema>;

/** Keyed by tenant and URL: no tenant learns a card, or how fast one comes, from another tenant's cache. */
const cards = new TTLCache<LinkCard>({ maxEntries: 2000, defaultTtlMs: 60 * 60 * 1000 });
const failures = new TTLCache<AppError>({ maxEntries: 2000, defaultTtlMs: 5 * 60 * 1000 });

/** Time for the whole card; an image or icon not copied within it stays null. */
const cardBudgetMs = 12_000;

/** A page's head sits in its first kilobytes; a page past this cap is not read at all. */
const pageMaxBytes = 1024 * 1024;

const readCard = async (url: string, organizationId: string): Promise<LinkCard> => {
  const budget = AbortSignal.timeout(cardBudgetMs);
  const page = await fetchLink(url, { accept: 'text/html,application/xhtml+xml', maxBytes: pageMaxBytes });
  const contentType = page.headers.get('content-type') ?? '';
  if (!/html/i.test(contentType)) throw linkUnavailable('not_html', url);

  const head = extractHead(page.body, contentType, page.url);
  const iconUrl = head.icon ?? new URL('/favicon.ico', page.url).href;
  const copies = isObjectStorageConfigured()
    ? await Promise.allSettled([head.image ? importImage(head.image, organizationId, budget) : null, importImage(iconUrl, organizationId, budget)])
    : [];
  const [image, icon] = copies.map((copy) => (copy.status === 'fulfilled' ? copy.value : null));

  return {
    url: page.url,
    type: head.type,
    title: head.title,
    description: head.description,
    publisher: head.siteName || new URL(page.url).hostname,
    image: image ?? null,
    icon: icon ?? null,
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
