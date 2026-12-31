// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import { ArrowDownAZIcon, CalendarIcon, MenuIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { type ChannelEntityType, type EntityRole, hierarchy } from 'shared';
import { z } from 'zod';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import type { TKey } from '~/lib/i18n-locales';
import { type TableBarAction, TableBarActionButton } from '~/modules/common/data-table/table-bar-action-button';
import { type TableBarFilters, TableBarShell } from '~/modules/common/data-table/table-bar-shell';
import type { IconComponent } from '~/modules/common/icons/types';
import { useLastShape } from '~/modules/common/last-shape-store';
import { useRoleSearchFilter } from '~/modules/common/search/use-role-search-filter';
import { gridPreviewLimit } from '~/modules/entities/entity-grid/base-entity-grid';
import { useArchivedSearchFilter } from '~/modules/entities/use-archived-search-filter';
import { FloatingAction } from '~/modules/navigation/floating-nav/floating-action';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

interface EntityGridBarSearch<TOrderBy extends string> {
  q?: string;
  orderBy: TOrderBy;
  role?: EntityRole;
  onlyArchived?: boolean;
}

/** One entry of a grid's sort menu; `value` is the list query's `orderBy`. */
export interface GridSortOption<TOrderBy extends string = string> {
  label: TKey;
  icon: IconComponent;
  value: TOrderBy;
}

/** `displayOrder` is the caller's menu order: only a grid of the caller's own channels offers it. */
export const gridSortOptions = {
  displayOrder: { label: 'c:menu_order', icon: MenuIcon, value: 'displayOrder asc' },
  name: { label: 'c:alphabetical', icon: ArrowDownAZIcon, value: 'name asc' },
  createdAt: { label: 'c:created_at', icon: CalendarIcon, value: 'createdAt desc' },
} as const satisfies Record<string, GridSortOption>;

/** A grid opens on its first sort option: its default is always one the menu shows. */
export const gridSortDefaults = <TOrderBy extends string>([first]: readonly [GridSortOption<TOrderBy>, ...GridSortOption<TOrderBy>[]]) => ({
  orderBy: first.value,
});

interface EntityGridBarProps<TOrderBy extends string> {
  queryKey: QueryKey;
  resource: TKey;
  searchVars: EntityGridBarSearch<TOrderBy>;
  /** The grid's one filters result; a grid with a `roleFilter` resets `role` too, one with an `archivedFilter` resets `onlyArchived`. */
  filters: TableBarFilters;
  setSearch: (search: Partial<EntityGridBarSearch<TOrderBy>>) => void;
  /** The first is the default (`gridSortDefaults`). */
  sortOptions: readonly GridSortOption<TOrderBy>[];
  focusView?: boolean;
  /** A floating button on a phone. */
  action?: TableBarAction;
  viewToggle?: ReactNode;
  /** Filters by this channel entity's roles. A discovery grid has none: a role narrows the backend scope to member rows. */
  roleFilter?: ChannelEntityType;
  /** Offers the list's archived rows; its API takes `onlyArchived`. */
  archivedFilter?: boolean;
  /** At or below `gridPreviewLimit` rows and unfiltered, only the action shows. */
  hideWhenFew?: boolean;
}

export function EntityGridBar<TOrderBy extends string>(props: EntityGridBarProps<TOrderBy>) {
  const { searchVars, filters, setSearch, sortOptions, focusView = false, action, roleFilter, archivedFilter, hideWhenFew = false } = props;
  const { orderBy, role, onlyArchived } = searchVars;
  const isMobile = useBreakpointBelow('sm');

  const total = useListQueryTotal(props.queryKey);
  // Until the total is known the last visit's decides: the bar has its place, or none, from the first frame
  const lastTotal = useLastShape(
    `tiles:${props.resource}:${window.location.pathname}`,
    z.number(),
    filters.isFiltered ? undefined : (total ?? undefined),
  );
  const isFew = (total ?? lastTotal ?? Number.POSITIVE_INFINITY) <= gridPreviewLimit;
  const roles = roleFilter ? hierarchy.getRoles(roleFilter) : [];
  const byRole = useRoleSearchFilter({ roles, value: role, onChange: (role) => setSearch({ role }) });
  const byArchived = useArchivedSearchFilter({ value: onlyArchived, onChange: (onlyArchived) => setSearch({ onlyArchived }) });
  const searchFilters = [...(roleFilter ? [byRole] : []), ...(archivedFilter ? [byArchived] : [])];

  if (hideWhenFew && !filters.isFiltered && isFew) {
    if (!action) return null;
    if (isMobile) return <FloatingAction {...action} />;
    return (
      <div className="flex items-center">
        <TableBarActionButton {...action} />
      </div>
    );
  }

  return (
    <TableBarShell
      {...{ filters, searchVars, total, action, focusView }}
      resource={props.resource}
      searchName="entitySearch"
      searchFilters={{ groups: searchFilters.flatMap(({ groups }) => groups), chips: searchFilters.flatMap(({ chips }) => chips) }}
      viewMenu={{
        sort: {
          options: sortOptions,
          value: orderBy,
          onChange: (value) => {
            const option = sortOptions.find((option) => option.value === value);
            if (option) setSearch({ orderBy: option.value });
          },
        },
      }}
      controls={props.viewToggle}
    />
  );
}
