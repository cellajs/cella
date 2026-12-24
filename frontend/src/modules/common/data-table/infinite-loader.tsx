// review:unreviewed

import { useTranslation } from 'react-i18next';
import { useInView } from '~/hooks/use-in-view';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { useFetchMoreOnDemand } from '~/modules/common/data-table/use-fetch-more-on-demand';
import { OfflineNote } from '~/modules/common/offline-note';
import type { ListPaging } from '~/query/lists/use-infinite-rows';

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

  if (!isOnline && hasNextPage) return <OfflineNote className="mt-4 justify-center">{t('c:offline.load_more')}</OfflineNote>;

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
    <svg aria-hidden viewBox="0 0 7 34" className="fill-foreground/30 stroke-foreground/30 mx-auto mt-8 mb-14 h-8.5 w-1.75">
      <circle cx="3.5" cy="1.5" r="1.5" stroke="none" />
      <circle cx="3.5" cy="10.5" r="1.5" stroke="none" />
      <circle cx="3.5" cy="19.5" r="1.5" stroke="none" />
      <circle cx="3.5" cy="30.5" r="2.75" fill="none" strokeWidth="1.5" />
    </svg>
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
