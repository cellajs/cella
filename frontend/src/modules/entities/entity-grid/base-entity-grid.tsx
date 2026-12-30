// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import { BirdIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { ContentPlaceholder, ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { InfiniteLoader } from '~/modules/common/data-table/infinite-loader';
import { NoRows } from '~/modules/common/data-table/no-rows';
import { DimWhileRead } from '~/modules/common/read-state';
import { Button } from '~/modules/ui/button';
import { Skeleton } from '~/modules/ui/skeleton';
import type { InfiniteRows } from '~/query/lists/use-infinite-rows';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/** Tiles a `preview` shows; an {@link EntityGridBar} with `hideWhenFew` hides itself at or below this count when unfiltered. */
export const gridPreviewLimit = 3;

const entityGridClass = tw('grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-6 lg:grid-cols-[repeat(auto-fill,minmax(330px,1fr))]');

interface BaseEntityGridProps<TEntity extends { id: string }> {
  resource: TKey;
  list: InfiniteRows<TEntity>;
  /** A grid passes its own props through the closure; tiles keep their identity when those props change. */
  renderTile: (entity: TEntity) => ReactNode;
  /** Tile height in px while loading. */
  skeletonHeight?: number;
  /** True while a search or filter is active. */
  isFiltered: boolean;
  onResetFilters?: () => void;
  /** Shows the first `gridPreviewLimit` tiles and a button that calls `onExpand` for the rest. */
  preview?: { onExpand: () => void };
  /** Sources the server total for the "Show N more" button. */
  queryKey?: QueryKey;
  /** Shown for an unfiltered empty list in place of "No <resource> yet". */
  emptyContent?: ReactNode;
}

// The total hook always needs a key; this key matches no cached list.
const noTotalKey: QueryKey = ['entity-grid', 'no-total'];

export function BaseEntityGrid<TEntity extends { id: string }>(props: BaseEntityGridProps<TEntity>) {
  const { list, preview, onResetFilters } = props;
  const { rows: entities, paging } = list;
  const { isNewSearch, error, hasNextPage } = paging;
  const { t } = useTranslation();
  const total = useListQueryTotal(props.queryKey ?? noTotalKey);

  // A failed first load has no tiles to keep: the failure shows in their place.
  if (!entities && error) return <ErrorPlaceholder error={error} />;

  // Matching the preview's tile count keeps the content below the grid in place when the tiles load.
  if (paging.isLoading || !entities) {
    return <EntityGridSkeleton tileHeight={props.skeletonHeight} count={preview ? gridPreviewLimit : undefined} />;
  }

  if (!isNewSearch && !error && entities.length === 0) {
    const emptyContent = props.emptyContent ?? (
      <ContentPlaceholder icon={BirdIcon} title="c:no_resource_yet" titleOptions={{ resource: t(props.resource, { count: 0 }) }} />
    );
    return <NoRows isFiltered={props.isFiltered} onResetFilters={onResetFilters} emptyContent={emptyContent} />;
  }

  const isLimited = !!preview && entities.length > gridPreviewLimit;
  const visibleEntities = isLimited ? entities.slice(0, gridPreviewLimit) : entities;
  // Without a list total, the loaded rows are the total only once every page is in
  const knownTotal = total ?? (hasNextPage ? null : entities.length);
  const expandLabel = knownTotal === null ? t('c:show_all') : t('c:show_more', { count: knownTotal - gridPreviewLimit });

  return (
    <div className="mb-12">
      <DimWhileRead reading={isNewSearch} className={entityGridClass}>
        {visibleEntities.map((entity) => (
          <Fragment key={entity.id}>{props.renderTile(entity)}</Fragment>
        ))}
      </DimWhileRead>

      {isLimited ? (
        <div className="mt-4 flex justify-center">
          <Button variant="ghost" onClick={preview.onExpand}>
            {expandLabel}
          </Button>
        </div>
      ) : (
        <InfiniteLoader paging={paging} />
      )}
    </div>
  );
}

function EntityGridSkeleton({ tileHeight = 215, count = 6 }: { tileHeight?: number; count?: number }) {
  return (
    <div className={cn(entityGridClass, 'mb-12')}>
      {Array.from({ length: count }).map((_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static keys are fine here as this is a skeleton
        <Skeleton key={index} className="w-full rounded-lg" style={{ height: `${tileHeight}px` }} />
      ))}
    </div>
  );
}
