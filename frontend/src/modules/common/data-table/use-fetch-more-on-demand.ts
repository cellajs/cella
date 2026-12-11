// review status:unreviewed

import { useEffect } from 'react';
import type { ListPaging } from '~/modules/common/data-table/use-infinite-rows';

interface UseFetchMoreOnDemandOptions {
  /** Level-triggered: true for as long as the UI wants more rows. */
  demand: boolean;
  paging: ListPaging | undefined;
}

export function useFetchMoreOnDemand({ demand, paging }: UseFetchMoreOnDemandOptions): void {
  const fetchMore = paging?.fetchMore;
  // A failing page blocks fetching: it must not retry in a loop.
  const blocked = !paging?.hasNextPage || !!paging.isFetching || !!paging.error;
  useEffect(() => {
    if (!demand || !fetchMore || blocked) return;
    fetchMore();
  }, [demand, fetchMore, blocked]);
}
