// review:unreviewed

import { pageSizeCap } from 'shared/sync/sync-pace';
import type { ListPage } from '~/query/types';

/** At most one of `skip` and `pageToken` is set. */
export interface PageRequest {
  maxPageSize: number;
  skip?: number;
  pageToken?: string;
}

/** Fetches all pages concurrently by `skip` using the first page's size, then continues by `pageToken` if `totalSize` grew. */
export async function fetchAllPages<T>(fetchPage: (page: PageRequest) => Promise<ListPage<T>>, maxPageSize = pageSizeCap): Promise<ListPage<T>> {
  const first = await fetchPage({ maxPageSize });
  const pageSize = first.results.length;
  const remaining = first.nextPageToken && pageSize > 0 ? Math.ceil((first.totalSize - pageSize) / pageSize) : 0;
  const skips = Array.from({ length: remaining }, (_, index) => (index + 1) * pageSize);
  const pages = [first, ...(await Promise.all(skips.map((skip) => fetchPage({ maxPageSize, skip }))))];

  let last = pages[pages.length - 1];
  while (last.nextPageToken) {
    last = await fetchPage({ maxPageSize, pageToken: last.nextPageToken });
    pages.push(last);
  }

  return { results: pages.flatMap((page) => page.results), totalSize: first.totalSize };
}
