import { useEffect } from 'react';

interface UseFetchMoreOnDemandOptions {
  /** Level-triggered: true for as long as the UI wants more rows. */
  demand: boolean;
  hasNextPage: boolean;
  isFetching: boolean;
  /** Blocks fetching while true: a failing page must not retry in a loop. */
  hasError: boolean;
  fetchMore?: () => Promise<unknown>;
}

export function useFetchMoreOnDemand({ demand, hasNextPage, isFetching, hasError, fetchMore }: UseFetchMoreOnDemandOptions): void {
  useEffect(() => {
    if (!demand || !fetchMore || isFetching || !hasNextPage || hasError) return;
    fetchMore();
  }, [demand, fetchMore, isFetching, hasNextPage, hasError]);
}
