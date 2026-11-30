import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { guardedFetch } from '#/lib/guarded-fetch';

/** Redirects a link may take: a short link, then the canonical address, then a consent or locale hop. */
const maxRedirects = 5;

/**
 * A link that answered, but not with what a card or an import reads. The URL stays out of the error, and so out of the
 * logs: only its hostname and the reason.
 */
export const linkUnavailable = (reason: string, url: string) =>
  new AppError(400, 'link_card_unavailable', 'info', { meta: { reason, hostname: new URL(url).hostname } });

interface FetchLinkOptions {
  accept: string;
  maxBytes: number;
  signal?: AbortSignal;
}

/**
 * Fetches a page or an image a member linked, through `guardedFetch`, as the app's bot: no cookie, no referrer.
 * @throws AppError 400 `link_card_unavailable` for an answer other than 200, and what `guardedFetch` throws.
 */
export const fetchLink = async (url: string, { accept, maxBytes, signal }: FetchLinkOptions) => {
  const headers = { Accept: accept, 'User-Agent': `${appConfig.slug}-bot/1.0 (+${appConfig.frontendUrl})` };
  const answer = await guardedFetch(url, { headers, maxBytes, maxRedirects, signal });
  if (answer.status !== 200) throw linkUnavailable(`status_${answer.status}`, url);
  return answer;
};
