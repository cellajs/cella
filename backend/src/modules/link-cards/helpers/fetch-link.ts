// review:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { guardedFetch } from '#/lib/guarded-fetch';

/** Redirects a link may take: a short link, then the canonical address, then a consent or locale hop. */
const maxRedirects = 5;

/** A link whose answer is unusable; the error, which logs keep, holds the hostname and the reason, never the URL. */
export const linkUnavailable = (reason: string, url: string) =>
  new AppError(400, 'link_card_unavailable', 'info', { meta: { reason, hostname: new URL(url).hostname } });

interface FetchLinkOpts {
  accept: string;
  maxBytes: number;
  /** Stops reading at this marker; see `GuardedFetchInit.readUntil`. */
  readUntil?: string;
}

/**
 * Fetches a page a member linked, with the app's bot `User-Agent` and no cookie or referrer.
 * @throws AppError 400 `link_card_unavailable` for an answer other than 200, and what `guardedFetch` throws.
 */
export const fetchLink = async (url: string, { accept, maxBytes, readUntil }: FetchLinkOpts) => {
  const headers = { Accept: accept, 'User-Agent': `${appConfig.slug}-bot/1.0 (+${appConfig.frontendUrl})` };
  const answer = await guardedFetch(url, { headers, maxBytes, maxRedirects, readUntil });
  if (answer.status !== 200) throw linkUnavailable(`status_${answer.status}`, url);
  return answer;
};
