// review:unreviewed

import { hashKey, type QueryKey, useIsFetching } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { objectKeys } from 'shared/utils/object-keys';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import type { TKey } from '~/lib/i18n-locales';
import { type TableBarAction, TableBarActionButton } from '~/modules/common/data-table/table-bar-action-button';
import { TableBarSearch, type TableBarSearchProps } from '~/modules/common/data-table/table-bar-search';
import { TableCount } from '~/modules/common/data-table/table-count';
import { TableFilterBar } from '~/modules/common/data-table/table-filter-bar';
import type { RowSelection } from '~/modules/common/data-table/use-row-selection';
import { ViewMenu, type ViewMenuProps } from '~/modules/common/data-table/view-menu';
import { FocusViewToggle } from '~/modules/common/focus-view';
import { countText } from '~/modules/common/search/count-text';
import type { SearchFilters } from '~/modules/common/search/types';
import { SelectionActionBar } from '~/modules/common/selection-action-bar';
import { FloatingAction } from '~/modules/navigation/floating-nav/floating-action';

interface TableBarFiltersOptions<T extends { q?: string }> {
  searchVars: T;
  setSearch: (values: Partial<T>) => void;
  /** Search values a reset writes; a filter is active while its key holds another value. */
  reset: Partial<T>;
}

/** What a list knows of its filters: one result feeds its bar and its empty state. */
export interface TableBarFilters {
  isFiltered: boolean;
  onSearch: (q: string) => void;
  onResetFilters: () => void;
}

export function tableBarFilters<T extends { q?: string }>({ searchVars, setSearch, reset }: TableBarFiltersOptions<T>): TableBarFilters {
  const isFiltered = objectKeys(reset).some((key) => {
    const current = searchVars[key];
    if (current === undefined) return false;
    // A list filter resets to an empty array, and no two empty arrays are one object: the length decides.
    if (Array.isArray(current)) return current.length > 0;
    return current !== reset[key];
  });

  return {
    isFiltered,
    onSearch: (q) => setSearch({ q } as Partial<T>),
    onResetFilters: () => setSearch(reset),
  };
}

export interface TableBarShellProps<TRow extends object> {
  filters: TableBarFilters;
  searchVars: { q?: string };
  /** Null while loading keeps the last count shown; undefined shows no count. */
  total: number | null | undefined;
  /** The query of a list the server filters: the search field spins while a new search, filter or sort waits for its response. */
  queryKey?: QueryKey;
  /** The counted noun, pluralized by the total. */
  resource: TKey;
  /** Identifies what the list counts: a new `countKey` or `resource` drops the kept count. */
  countKey?: string;
  searchName: string;
  allowOfflineSearch?: boolean;
  /** `onOpen` is called on a focus or press in the field, e.g. to start reading its options. */
  searchField?: Partial<Pick<TableBarSearchProps, 'wide' | 'label'>> & { onOpen?: () => void };
  /** Before the count; on a phone a floating button */
  action?: TableBarAction;
  /** False keeps the action in the row on a phone. */
  floatAction?: boolean;
  /** Beside the count; a wide search leaves it out. */
  countExtra?: ReactNode;
  searchFilters?: SearchFilters;
  /** Its export takes the bar's count unless the export sets `count`, even to undefined. */
  viewMenu?: ViewMenuProps<TRow>;
  /** After the view menu */
  controls?: ReactNode;
  /** Shows the focus view toggle from `lg` up */
  focusView?: boolean;
  sticky?: boolean;
  selection?: RowSelection<TRow>;
  /** In the selection bar, beside its clear button */
  selectionActions?: ReactNode;
  /** Rendered below the bar */
  after?: ReactNode;
}

const noFilters: SearchFilters = { groups: [], chips: [] };

export function TableBarShell<TRow extends object>({
  filters,
  searchVars,
  total,
  queryKey,
  resource,
  countKey,
  searchName,
  allowOfflineSearch,
  searchField = {},
  action,
  floatAction = true,
  countExtra,
  searchFilters = noFilters,
  viewMenu,
  controls,
  focusView = true,
  sticky,
  selection,
  selectionActions,
  after,
}: TableBarShellProps<TRow>) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const isActionFloating = !!action && floatAction && isMobile;

  const { isFiltered, onSearch, onResetFilters } = filters;
  const { wide, label, onOpen } = searchField;

  // Keeps the last known count and its wording while `total` is null; a new `resource` or `countKey` drops it.
  const counted = `${resource}:${countKey ?? ''}`;
  const [kept, setKept] = useState({ total, counted, found: isFiltered });
  if (counted !== kept.counted || (total !== null && (total !== kept.total || isFiltered !== kept.found)))
    setKept({ total, counted, found: isFiltered });
  const shownTotal = kept.total ?? null;
  const resultCount = shownTotal === null ? undefined : { count: shownTotal, resource };
  // Empty for no results: the list's empty state says so and offers the clear
  const foundCount = kept.found && resultCount?.count ? countText(t, resultCount, { found: true }) : '';

  // A first load shows pending rows and no spinner: only a list that kept a count waits under it.
  const keyHash = queryKey && hashKey(queryKey);
  const awaitsResponse = useIsFetching({ predicate: (query) => query.queryHash === keyHash && query.state.data === undefined }) > 0;

  return (
    <>
      <TableFilterBar
        searchVars={searchVars}
        isFiltered={isFiltered}
        onResetFilters={onResetFilters}
        sticky={sticky}
        foundCount={foundCount}
        wideSearch={wide}
        search={
          // No box of its own unless wide: a focus or press anywhere in the field, closed on a phone too, calls `onOpen`.
          <div className={wide ? 'flex items-start' : 'contents'} onFocusCapture={onOpen} onPointerDownCapture={onOpen}>
            <TableBarSearch
              {...searchFilters}
              isFiltered={isFiltered}
              allowOfflineSearch={allowOfflineSearch}
              wide={wide}
              isSearching={awaitsResponse && shownTotal !== null}
              name={searchName}
              label={label ?? t('c:placeholder.search_list')}
              value={searchVars.q ?? ''}
              resultCount={resultCount}
              onSearch={onSearch}
              onReset={onResetFilters}
            />
          </div>
        }
        actions={action && !isActionFloating && <TableBarActionButton {...action} />}
        count={
          !wide && (
            <TableCount count={shownTotal} found={kept.found} resource={resource}>
              {countExtra}
            </TableCount>
          )
        }
        controls={
          <>
            <ViewMenu {...viewMenu} export={viewMenu?.export && { count: resultCount, ...viewMenu.export }} />
            {controls}
            {focusView && <FocusViewToggle />}
          </>
        }
      />

      {isActionFloating && <FloatingAction {...action} />}
      {selection && (
        <SelectionActionBar count={selection.rows.length} onClear={selection.clear}>
          {selectionActions}
        </SelectionActionBar>
      )}
      {after}
    </>
  );
}
