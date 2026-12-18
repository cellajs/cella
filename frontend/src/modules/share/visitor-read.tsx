// review:unreviewed

import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '~/lib/api';
import { PageSpinner } from '~/modules/common/spinner';
import { ReadFailed } from '~/modules/share/read-failed';
import { ShareOpensNothing } from '~/modules/share/share-opens-nothing';

/** Renders a visitor view's shared row once fetched: a 404 opens nothing, any other failure offers a retry. */
export function VisitorRead<T>({ query, children }: { query: UseQueryResult<T>; children: (row: T) => ReactNode }) {
  if (query.isPending) return <PageSpinner />;
  if (query.error instanceof ApiError && query.error.status === 404) return <ShareOpensNothing />;
  if (query.isError) return <ReadFailed onRetry={() => query.refetch()} />;
  return children(query.data);
}
