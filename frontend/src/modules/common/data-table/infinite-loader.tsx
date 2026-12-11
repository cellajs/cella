// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { useInView } from '~/hooks/use-in-view';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { useFetchMoreOnDemand } from '~/modules/common/data-table/use-fetch-more-on-demand';
import type { ListPaging } from '~/modules/common/data-table/use-infinite-rows';

interface InfiniteLoaderProps {
  paging: ListPaging;
  /** False for a virtualized DataGrid, which fetches through `onNearEndChange`. */
  fetchOnView?: boolean;
}

/** A paged list's end: it fetches the next page in view and shows the fetch, its failure or the end marker. */
export function InfiniteLoader({ paging, fetchOnView = true }: InfiniteLoaderProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const { isFetching, error, hasNextPage } = paging;

  // inView is level-triggered state: a sentinel entering view during a fetch is served once that fetch settles.
  const { ref: measureRef, inView } = useInView();
  useFetchMoreOnDemand({ demand: fetchOnView && inView, paging });

  if (error) return <div className="text-destructive my-8 text-center text-sm">{t('error:load_more_failed')}</div>;

  if (!isOnline && hasNextPage) return <div className="text-muted-foreground mt-4 w-full text-center text-sm italic">{t('c:offline.load_more')}</div>;

  return (
    <>
      {fetchOnView && paging.fetchMore && hasNextPage && <div ref={measureRef} className="h-8 w-full" />}

      {isFetching && hasNextPage && <Loading />}
      {!isFetching && !hasNextPage && <AllLoaded />}
    </>
  );
}

function AllLoaded() {
  return (
    <div aria-hidden className="text-faint-foreground mt-4 mb-10 w-full text-center text-xl">
      <div>&#183;</div>
      <div className="-mt-5">&#183;</div>
      <div className="-mt-5">&#183;</div>
      <div className="-mt-3">&#176;</div>
    </div>
  );
}

function Loading() {
  const { t } = useTranslation();
  return (
    <div className="relative top-4 mb-10 flex h-0 w-full animate-pulse items-center justify-center gap-1 opacity-50">
      <span className="sr-only">{t('c:loading')}</span>
      <div className="bg-foreground h-1 w-3 animate-bounce rounded-full [animation-delay:-0.3s]" />
      <div className="bg-foreground h-1 w-3 animate-bounce rounded-full [animation-delay:-0.15s]" />
      <div className="bg-foreground h-1 w-3 animate-bounce rounded-full" />
    </div>
  );
}
