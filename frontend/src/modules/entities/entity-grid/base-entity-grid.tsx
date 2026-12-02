import type { QueryKey } from '@tanstack/react-query';
import { BirdIcon, SearchIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { InfiniteLoader } from '~/modules/common/data-table/infinite-loader';
import { Button } from '~/modules/ui/button';
import { Skeleton } from '~/modules/ui/skeleton';
import { useListQueryTotal } from '~/query/basic/use-list-query-total';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/** limitedView shows at most this many tiles, and {@link EntityGridBar} hides itself at or below it when unfiltered. */
export const gridPreviewLimit = 3;

const entityGridClass = tw('grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-6 lg:grid-cols-[repeat(auto-fill,minmax(330px,1fr))]');

interface BaseEntityGridProps<TEntity extends { id: string }> {
  label: TKey;
  entities?: TEntity[];
  /** Renders one tile; a grid passes its own props through the closure, and tiles keep their identity when those change. */
  renderTile: (entity: TEntity) => ReactNode;
  /** Tile height in px while loading. */
  skeletonHeight?: number;
  isLoading: boolean;
  isFetching: boolean;
  /** The list query's error: it holds back the empty state, and the loader reports the failed page and stops paging. */
  error: unknown;
  hasNextPage?: boolean;
  fetchMore: () => Promise<unknown>;
  /** A search or filter is active: an empty list shows "No … found" (else "No … yet"). */
  isFiltered: boolean;
  /** Offered under the empty state. */
  onResetFilters?: () => void;
  /** Shows at most {@link gridPreviewLimit} tiles and a "Show N more" button. */
  limitedView?: boolean;
  onExpand?: () => void;
  /** List query key; with limitedView, sources the server total for the "Show N more" button. */
  queryKey?: QueryKey;
}

// Total subscriptions need a key unconditionally; this one never matches a cached list.
const noTotalKey: QueryKey = ['entity-grid', 'no-total'];

function EntityGridSkeleton({ tileHeight = 215, count = 6 }: { tileHeight?: number; count?: number }) {
  return (
    <div className={cn(entityGridClass, 'mount-fade mb-12 duration-300')}>
      {Array.from({ length: count }).map((_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static keys are fine here as this is a skeleton
        <Skeleton key={index} className="w-full rounded-lg" style={{ height: `${tileHeight}px` }} />
      ))}
    </div>
  );
}

export function BaseEntityGrid<TEntity extends { id: string }>(props: BaseEntityGridProps<TEntity>) {
  const { entities, isFetching, error, hasNextPage, onResetFilters } = props;
  const { t } = useTranslation();
  const total = useListQueryTotal(props.queryKey ?? noTotalKey);

  // The skeleton draws as many tiles as a limited view shows. What follows the grid stays put when they land.
  if (props.isLoading || !entities) {
    return <EntityGridSkeleton tileHeight={props.skeletonHeight} count={props.limitedView ? gridPreviewLimit : undefined} />;
  }

  if (!isFetching && !error && entities.length === 0) {
    const resource = t(props.label, { count: 0 });
    return props.isFiltered ? (
      <ContentPlaceholder icon={SearchIcon} title="c:no_resource_found" titleOptions={{ resource }}>
        {onResetFilters && (
          <Button variant="secondary" onClick={onResetFilters}>
            {t('c:clear_all')}
          </Button>
        )}
      </ContentPlaceholder>
    ) : (
      <ContentPlaceholder icon={BirdIcon} title="c:no_resource_yet" titleOptions={{ resource }} />
    );
  }

  const isLimited = props.limitedView && entities.length > gridPreviewLimit;
  const visibleEntities = isLimited ? entities.slice(0, gridPreviewLimit) : entities;
  // Without a list total, the loaded rows are the total only once every page is in
  const knownTotal = total ?? (hasNextPage ? null : entities.length);
  const expandLabel = knownTotal === null ? t('c:show_all') : t('c:show_more', { count: knownTotal - gridPreviewLimit });

  return (
    <div className="mb-12">
      <div className={entityGridClass}>
        {visibleEntities.map((entity) => (
          <Fragment key={entity.id}>{props.renderTile(entity)}</Fragment>
        ))}
      </div>

      {isLimited ? (
        <div className="mt-4 flex justify-center">
          <Button variant="ghost" onClick={props.onExpand}>
            {expandLabel}
          </Button>
        </div>
      ) : (
        <InfiniteLoader hasNextPage={!!hasNextPage} isFetching={isFetching} isFetchMoreError={!!error} fetchMore={props.fetchMore} />
      )}
    </div>
  );
}
