// review status:unreviewed

import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import type { TKey } from '~/lib/i18n-locales';
import { TableBarSearch, type TableBarSearchProps } from '~/modules/common/data-table/table-bar-search';
import { TableCount } from '~/modules/common/data-table/table-count';
import { TableFilterBar } from '~/modules/common/data-table/table-filter-bar';
import type { ColumnState } from '~/modules/common/data-table/types';
import { ViewMenu, type ViewMenuExport, type ViewMenuSort } from '~/modules/common/data-table/view-menu';
import type { TriggerRef } from '~/modules/common/dialoger/use-dialoger';
import { FocusView } from '~/modules/common/focus-view';
import type { IconComponent } from '~/modules/common/icons/types';
import { countText } from '~/modules/common/search-chips/count-text';
import type { SearchChipsFieldProps, SearchFilters } from '~/modules/common/search-chips/types';
import { SelectionActionBar } from '~/modules/common/selection-action-bar';
import { FloatingAction } from '~/modules/navigation/floating-nav/floating-action';
import { Button } from '~/modules/ui/button';

interface TableBarFiltersOptions<T extends { q?: string }> {
  searchVars: T;
  setSearch: (values: Partial<T>) => void;
  clearSelection?: () => void;
  /** Search values a reset writes; a filter is active while its key holds another value. */
  reset: Partial<T>;
}

export function useTableBarFilters<T extends { q?: string }>(options: TableBarFiltersOptions<T>) {
  const { searchVars, setSearch, clearSelection, reset } = options;
  const isFiltered = Object.entries(reset).some(([key, value]) => {
    const current = searchVars[key as keyof T];
    if (current === undefined) return false;
    // A list filter resets to an empty array, and no two empty arrays are one object: the length decides.
    if (Array.isArray(current)) return current.length > 0;
    return current !== value;
  });

  const onSearch = (q: string) => {
    clearSelection?.();
    setSearch({ q } as Partial<T>);
  };

  const onResetFilters = () => {
    setSearch(reset);
    clearSelection?.();
  };

  return { isFiltered, onSearch, onResetFilters };
}

export interface TableBarAction {
  icon: IconComponent;
  /** Translated text; a phone row keeps it for screen readers only. */
  label: string;
  ariaLabel?: string;
  /** Receives the button's ref, for a dialog to return focus to. */
  onClick: (triggerRef: TriggerRef) => void;
}

export function TableBarActionButton({ action }: { action: TableBarAction }) {
  const ref = useRef<HTMLButtonElement>(null);
  const { icon: Icon, label, ariaLabel, onClick } = action;

  return (
    <Button ref={ref} aria-label={ariaLabel} onClick={() => onClick(ref)}>
      <Icon />
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );
}

export interface TableBarShellProps<TRow extends object> extends Omit<ReturnType<typeof useTableBarFilters>, 'onSearch'> {
  onSearch: SearchChipsFieldProps['onSearch'];
  searchVars: { q?: string };
  /** Null while loading keeps the last count shown; undefined shows no count. */
  total: number | null | undefined;
  /** Count label, pluralized by the total. */
  label: TKey;
  /** Identifies what the list counts: a new `countKey` or `label` drops the kept count. */
  countKey?: string;
  searchName: string;
  allowOfflineSearch?: boolean;
  /** `onOpen` is called on a focus or press in the field, e.g. to start reading its options. */
  searchField?: Partial<Pick<TableBarSearchProps, 'wide' | 'label' | 'isSearching'>> & { onOpen?: () => void };
  /** Columns the view menu lists and an export writes; a grid has none. */
  columnState?: ColumnState<TRow>;
  /** Before the count; on a phone a floating button */
  action?: TableBarAction;
  /** False keeps the action in the row on a phone. */
  floatAction?: boolean;
  /** Beside the count; a wide search leaves it out. */
  countExtra?: ReactNode;
  searchFilters?: SearchFilters;
  sort?: ViewMenuSort;
  /** The export takes the bar's count unless the options set `count`, even to undefined. */
  export?: ViewMenuExport<TRow>;
  /** Dropdowner items the view menu shows after its own sections. */
  viewMenuRows?: ReactNode;
  /** Dropdowner items the view menu shows before its own sections, such as a period. */
  viewMenuLead?: ReactNode;
  /** Short text the view button shows in place of its label, such as the period "14d". */
  viewValue?: string;
  /** A state the view menu holds that stays on, such as a live follow: the view button takes the brand's color, and this text names it to a screen reader. */
  viewHighlight?: string;
  /** After the view menu */
  controls?: ReactNode;
  /** Shows the focus view toggle from `lg` up */
  focusView?: boolean;
  sticky?: boolean;
  selection?: { count: number; onClear: () => void; children: ReactNode };
  /** Rendered below the bar */
  after?: ReactNode;
}

const noFilters: SearchFilters = { groups: [], chips: [] };

export function TableBarShell<TRow extends object>({
  isFiltered,
  onSearch,
  onResetFilters,
  searchVars,
  total,
  label,
  countKey,
  searchName,
  allowOfflineSearch,
  searchField = {},
  columnState,
  action,
  floatAction = true,
  countExtra,
  searchFilters = noFilters,
  sort,
  export: exportOptions,
  viewMenuRows,
  viewMenuLead,
  viewValue,
  viewHighlight,
  controls,
  focusView = true,
  sticky,
  selection,
  after,
}: TableBarShellProps<TRow>) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const isActionFloating = !!action && floatAction && isMobile;

  const { wide, label: searchLabel, isSearching, onOpen } = searchField;

  // Keeps the last known count while `total` is null; a new `label` or `countKey` drops it.
  const counted = `${label}:${countKey ?? ''}`;
  const [kept, setKept] = useState({ total, counted });
  if (counted !== kept.counted || (total !== null && total !== kept.total)) setKept({ total, counted });
  const shownTotal = kept.total ?? null;
  const resultCount = shownTotal === null ? undefined : { count: shownTotal, resource: label };
  // Empty for no results: the list's empty state says so and offers the clear
  const foundCount = isFiltered && resultCount?.count ? countText(t, resultCount, { found: true }) : '';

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
              isSearching={isSearching}
              name={searchName}
              label={searchLabel ?? t('c:placeholder.search_list')}
              value={searchVars.q ?? ''}
              resultCount={resultCount}
              onSearch={onSearch}
              onReset={onResetFilters}
            />
          </div>
        }
        actions={action && !isActionFloating && <TableBarActionButton action={action} />}
        count={
          !wide && (
            <TableCount count={shownTotal} found={isFiltered} label={label}>
              {countExtra}
            </TableCount>
          )
        }
        controls={
          <>
            <ViewMenu
              sort={sort}
              {...columnState}
              export={exportOptions && { count: resultCount, ...exportOptions }}
              lead={viewMenuLead}
              value={viewValue}
              highlight={viewHighlight}
            >
              {viewMenuRows}
            </ViewMenu>
            {controls}
            {focusView && <FocusView />}
          </>
        }
      />

      {isActionFloating && <FloatingAction {...action} />}
      {selection && <SelectionActionBar {...selection} />}
      {after}
    </>
  );
}
