// review:unreviewed

import {
  infoQueryOptions,
  openApiSpecQueryOptions,
  operationsQueryOptions,
  prefetchTagDetails,
  schemasQueryOptions,
  schemaTagsQueryOptions,
  tagsQueryOptions,
} from '~/modules/docs/query';
import { queryClient } from '~/query/query-client';

/** Error responses dedupe on the schemas. Operations prefetch for the service worker to cache for offline search. */
export async function docsLayoutLoader(): Promise<void> {
  const [tags] = await Promise.all([queryClient.query(tagsQueryOptions), queryClient.query(schemasQueryOptions)]);
  for (const tag of tags) {
    if (tag.count > 0) prefetchTagDetails(tag.name);
  }
  void queryClient.query(operationsQueryOptions).catch(() => {});
  void queryClient.query(infoQueryOptions).catch(() => {});
}

export async function operationsLoader(): Promise<void> {
  await Promise.all([queryClient.query(operationsQueryOptions), queryClient.query(infoQueryOptions)]);
}

export async function schemasLoader(): Promise<void> {
  await Promise.all([queryClient.query(schemasQueryOptions), queryClient.query(schemaTagsQueryOptions)]);
}

export async function overviewLoader(): Promise<void> {
  await Promise.all([queryClient.query(infoQueryOptions), queryClient.query(openApiSpecQueryOptions)]);
}
