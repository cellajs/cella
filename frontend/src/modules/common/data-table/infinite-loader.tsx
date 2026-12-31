// review:unreviewed

import { useTranslation } from 'react-i18next';
import { useInView } from '~/hooks/use-in-view';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { useFetchMoreOnDemand } from '~/modules/common/data-table/use-fetch-more-on-demand';
import { OfflineNote } from '~/modules/common/offline-note';
import { Button } from '~/modules/ui/button';
import { Skeleton } from '~/modules/ui/skeleton';
import type { ListPaging } from '~/query/lists/use-infinite-rows';

interface InfiniteLoaderProps {
  paging: ListPaging;
  /** False for a virtualized DataGrid, which fetches through `onNearEndChange`. */
  fetchOnView?: boolean;
  /** The list draws its own pending rows or tiles while `showsPendingEnd`. */
  hidePending?: boolean;
}

/** Placeholders at the end of a list with more pages. They stand there before the fetch: the rows that arrive take their place. */
export const pendingEndCount = 3;

/** Whether a list ends in placeholders: not after a failed fetch or offline, which say so there. */
export const showsPendingEnd = ({ hasNextPage, error }: ListPaging, isOnline: boolean) => hasNextPage && !error && isOnline;

/** A paged list's end: it fetches the next page before it is in view and shows a failure or the end marker. A list that arrives whole has no marker. */
export function InfiniteLoader({ paging, fetchOnView = true, hidePending }: InfiniteLoaderProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const { isFetching, error, isRefreshError, retry, hasNextPage, fetchMore } = paging;

  // inView is level-triggered state: a sentinel entering view during a fetch is served once that fetch settles.
  const { ref: measureRef, inView } = useInView({ rootMargin: '600px 0px' });
  useFetchMoreOnDemand({ demand: fetchOnView && inView, paging });

  if (error) {
    return (
      <div className="my-8 flex flex-wrap items-center justify-center gap-3 text-sm">
        <span className="text-destructive">{t(isRefreshError ? 'error:refresh_list_failed' : 'error:load_more_failed')}</span>
        {retry && (
          <Button variant="secondary" size="sm" loading={isFetching} onClick={retry}>
            {t('c:try_again')}
          </Button>
        )}
      </div>
    );
  }

  if (!isOnline && hasNextPage) return <OfflineNote className="mt-4 justify-center">{t('c:offline.load_more')}</OfflineNote>;

  return (
    <>
      {!hidePending && showsPendingEnd(paging, isOnline) && <PendingBlocks />}
      {fetchOnView && fetchMore && hasNextPage && <div ref={measureRef} className="h-8 w-full" />}
      {/* It stays while the list refetches: the list's end keeps its place */}
      {fetchMore && !hasNextPage && <AllLoaded />}
    </>
  );
}

function PendingBlocks() {
  return (
    <div aria-hidden className="mt-3 flex flex-col gap-3">
      <Skeleton className="h-20" />
      <Skeleton className="h-20" />
      <Skeleton className="h-20" />
    </div>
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
