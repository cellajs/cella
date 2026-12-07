import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/error';
import { isObjectStorageConfigured } from '#/lib/object-storage';
import { TTLCache } from '#/lib/ttl-cache';
import { extractHead } from '#/modules/link-cards/helpers/extract-head';
import { fetchLink, linkUnavailable } from '#/modules/link-cards/helpers/fetch-link';
import type { linkCardSchema } from '#/modules/link-cards/link-cards-schema';
import { importImage } from '#/modules/link-cards/operations/import-image';
import { getIsoDate } from '#/utils/iso-date';

type LinkCard = Omit<z.infer<typeof linkCardSchema>, 'cached'>;

/** One process's cards, read again after an hour; a failure is answered again for five minutes. */
const cards = new TTLCache<LinkCard>({ maxSize: 2000, defaultTtl: 60 * 60 * 1000 });
const failures = new TTLCache<AppError>({ maxSize: 2000, defaultTtl: 5 * 60 * 1000 });

/** The whole card, its image and icon included: what is not copied by then stays null. */
const cardBudgetMs = 12_000;

/** A page's head sits in its first kilobytes; a page past this cap is not read at all. */
const pageMaxBytes = 1024 * 1024;

/** Reads the page, then copies its image and icon into the organization's folder in parallel; without S3 keys the card is text alone. */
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
 * The card of a page, from this process's cache or read now (`readCard`); callers asking for one URL at once share a
 * read. Takes no tenant or user: a card is the same for every reader.
 * @param url A URL the request schema accepted; its fragment is dropped.
 * @param organizationId The request's organization, whose folder a card read now copies its images into.
 * @param refresh Reads the page again past a cached card or failure, and caches the new answer.
 * @throws AppError 400 `link_card_unavailable` or what `guardedFetch` throws, the same for five minutes.
 */
export const resolveCard = async (url: string, organizationId: string, refresh = false): Promise<LinkCard & { cached: boolean }> => {
  const target = new URL(url);
  target.hash = '';
  const key = target.href;

  if (!refresh) {
    const cached = cards.get(key);
    if (cached) return { ...cached, cached: true };
    const failure = failures.get(key);
    if (failure) throw failure;
  }

  try {
    const card = refresh ? await readCard(key, organizationId) : await cards.load(key, () => readCard(key, organizationId));
    if (refresh) cards.set(key, card);
    return { ...card, cached: false };
  } catch (err) {
    if (err instanceof AppError) failures.set(key, err);
    throw err;
  }
};
