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

/**
 * One process's cards by tenant and URL, read again after an hour; a failure is answered again for five minutes. A
 * tenant never hears from another's cache: neither a card nor how fast it comes.
 */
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
 * The card of a page, from the tenant's cache in this process or read now (`readCard`); callers of one tenant asking
 * for one URL at once share a read.
 * @param url A URL the request schema accepted; its fragment is dropped.
 * @param scope The request's tenant, whose cache answers, and organization, whose folder a read copies its images into.
 * @param refresh Reads the page again past a cached card or failure, and caches the new answer.
 * @throws AppError 400 `link_card_unavailable` or what `guardedFetch` throws, the same for five minutes.
 */
export const resolveCard = async (url: string, scope: { tenantId: string; organizationId: string }, refresh = false): Promise<LinkCard> => {
  const target = new URL(url);
  target.hash = '';
  const href = target.href;
  const key = `${scope.tenantId}|${href}`;

  if (!refresh) {
    const cached = cards.get(key);
    if (cached) return cached;
    const failure = failures.get(key);
    if (failure) throw failure;
  }

  try {
    const card = refresh ? await readCard(href, scope.organizationId) : await cards.load(key, () => readCard(href, scope.organizationId));
    if (refresh) cards.set(key, card);
    return card;
  } catch (err) {
    if (err instanceof AppError) failures.set(key, err);
    throw err;
  }
};
