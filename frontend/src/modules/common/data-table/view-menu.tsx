// review status:unreviewed

import { DownloadIcon, SlidersHorizontalIcon } from 'lucide-react';
import { type Dispatch, Fragment, type ReactNode, type SetStateAction, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow, useCurrentBreakpoint } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { exportToCsv } from '~/lib/export';
import type { TKey } from '~/lib/i18n-locales';
import { breakpointOrder } from '~/modules/common/data-grid/utils/breakpoint-utils';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';
import { DropdownActionGroup, DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { DropdownSelectItem } from '~/modules/common/dropdowner/dropdown-select-item';
import { DropdownToggleItem } from '~/modules/common/dropdowner/dropdown-toggle-item';
import { dropdowner } from '~/modules/common/dropdowner/use-dropdowner';
import type { IconComponent } from '~/modules/common/icons/types';
import { countText } from '~/modules/common/search-chips/count-text';
import type { ResultCount } from '~/modules/common/search-chips/types';
import { StatusDot } from '~/modules/common/status-dot';
import { toaster } from '~/modules/common/toaster/toaster';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { Button } from '~/modules/ui/button';
import type { PageRequest } from '~/query/lists/fetch-all-pages';
import { readWholeList } from '~/query/lists/read-whole-list';
import type { ListPage } from '~/query/types';

export interface ViewMenuSort {
  options: readonly { name: TKey; value: string; icon: IconComponent }[];
  value: string;
  onChange: (value: string) => void;
}

interface ViewMenuExportRows<TRow> {
  selectedRows?: TRow[];
  /** The filtered list's count, shown on the item that exports every row; absent while the list loads. */
  count?: ResultCount;
}

/** A CSV of the rows as the columns show them, downloaded right away. */
interface ViewMenuCsvExport<TRow> extends ViewMenuExportRows<TRow> {
  /** Without extension. */
  filename: string;
  fetchRows: (page: PageRequest) => Promise<ListPage<TRow>>;
}

/** An app's own export: `format` labels it, and `onExport` receives the selected rows, or null for every row. */
interface ViewMenuOwnExport<TRow> extends ViewMenuExportRows<TRow> {
  format: string;
  onExport: (selectedRows: TRow[] | null) => void;
}

export type ViewMenuExport<TRow> = ViewMenuCsvExport<TRow> | ViewMenuOwnExport<TRow>;

interface ViewMenuProps<TRow extends object> {
  sort?: ViewMenuSort;
  columns?: ColumnOrColumnGroup<TRow>[];
  setColumns?: Dispatch<SetStateAction<ColumnOrColumnGroup<TRow>[]>>;
  /** A person hid a column its definition shows, which the button's dot marks. */
  hidesDefaultColumn?: boolean;
  /** A CSV export shows only with `columns`, which name what it writes. */
  export?: ViewMenuExport<TRow>;
  /** App rows before the built-in sections, such as a period. */
  lead?: ReactNode;
  /** Short text the button shows in place of its label, such as the period "14d". */
  value?: string;
  /** A state the menu holds that stays on, such as a live follow: the button takes the brand's color, and this text names it to a screen reader. */
  highlight?: string;
  /** App rows after the built-in sections, made of dropdowner items like `DropdownToggleItem`. */
  children?: ReactNode;
}

/** A column the grid hides at breakpoint index `bp` has nothing to toggle. */
function isShownAt<TRow>(column: ColumnOrColumnGroup<TRow>, bp: number) {
  if ('minBreakpoint' in column && column.minBreakpoint && bp < breakpointOrder[column.minBreakpoint]) return false;
  if ('maxBreakpoint' in column && column.maxBreakpoint && bp > breakpointOrder[column.maxBreakpoint]) return false;
  return true;
}

/** One dropdowner menu: a popup from `sm` up and a drawer below. */
export function ViewMenu<TRow extends object>({
  sort,
  columns,
  setColumns,
  hidesDefaultColumn,
  export: exportOptions,
  lead,
  value,
  highlight,
  children,
}: ViewMenuProps<TRow>) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const breakpoint = useCurrentBreakpoint();
  const isPhone = useBreakpointBelow('sm');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = `view-menu-${useId()}`;

  // Columns without a text name (checkbox, ellipsis) have nothing to list
  const toggleable = (columns ?? []).filter(
    (column) => typeof column.name === 'string' && column.name && isShownAt(column, breakpointOrder[breakpoint]),
  );
  const columnsShown = setColumns && toggleable.length > 1;
  const hasHidden = columnsShown && hidesDefaultColumn;

  // One export at a time: while an export reads its pages, the export items wait and a second press does nothing
  const [isExporting, setIsExporting] = useState(false);
  const exportingRef = useRef(false);

  const csv = exportOptions && 'fetchRows' in exportOptions ? exportOptions : null;
  const download = (rows: TRow[]) => {
    if (columns && csv) exportToCsv(columns, rows, `${csv.filename}.csv`);
  };
  // A promise chain: the React Compiler refuses a `try` without `catch`
  const downloadAll = () => {
    if (!csv || exportingRef.current) return;
    exportingRef.current = true;
    setIsExporting(true);
    // A short or failed read saves nothing: a CSV that misses rows reads as complete
    return readWholeList(csv.fetchRows, { list: csv.filename })
      .then(download, () => toaster.error(t('c:export.stopped.text')))
      .finally(() => {
        exportingRef.current = false;
        setIsExporting(false);
      });
  };
  const exportRowsOf = (rows: TRow[] | null) => {
    if (exportOptions && 'onExport' in exportOptions) return exportOptions.onExport(rows);
    return rows ? download(rows) : downloadAll();
  };

  // Offline only a CSV of the selection stays enabled: its rows are in memory, other exports read from the server
  const selectedRows = exportOptions?.selectedRows ?? [];
  const exportRows = [
    { note: exportOptions?.count ? countText(t, exportOptions.count) : null, rows: null, disabled: !isOnline || exportOptions?.count?.count === 0 },
    ...(selectedRows.length
      ? [{ note: t('c:resource_count', { count: selectedRows.length, resource: t('c:selected') }), rows: selectedRows, disabled: !isOnline && !csv }]
      : []),
  ];
  const format = exportOptions && 'format' in exportOptions ? exportOptions.format : 'CSV';

  const sections: [string, ReactNode][] = [];
  if (lead) sections.push(['lead', lead]);
  if (sort) {
    sections.push([
      'sort',
      <DropdownActionGroup key="sort" label={t('c:sort')}>
        {sort.options.map((option) => (
          <DropdownSelectItem
            key={option.value}
            icon={option.icon}
            selected={option.value === sort.value}
            onSelect={() => sort.onChange(option.value)}
          >
            {t(option.name)}
          </DropdownSelectItem>
        ))}
      </DropdownActionGroup>,
    ]);
  }
  if (columnsShown) {
    sections.push([
      'columns',
      <DropdownActionGroup key="columns" label={t('c:columns')}>
        {toggleable.map((column) => (
          <DropdownToggleItem
            key={column.key}
            checked={!column.hidden}
            onCheckedChange={() => setColumns((prev) => prev.map((item) => (item.key === column.key ? { ...item, hidden: !item.hidden } : item)))}
          >
            {column.name}
          </DropdownToggleItem>
        ))}
      </DropdownActionGroup>,
    ]);
  }
  if (exportOptions && (columns || !csv)) {
    sections.push([
      'export',
      <DropdownActionGroup key="export" label={t('c:export')}>
        {exportRows.map(({ note, rows, disabled }) => (
          <DropdownActionItem
            key={rows ? 'selected' : 'all'}
            icon={DownloadIcon}
            onSelect={() => exportRowsOf(rows)}
            loading={isExporting}
            disabled={disabled}
          >
            <span>{format}</span>
            {note && <span className="text-muted-foreground text-xs">{note}</span>}
          </DropdownActionItem>
        ))}
      </DropdownActionGroup>,
    ]);
  }
  if (children) sections.push(['app', children]);

  const content = sections.map(([key, section], index) => (
    <Fragment key={key}>
      {index > 0 && <DropdownActionSeparator />}
      {section}
    </Fragment>
  ));

  // The dropdowner holds what it was opened with: refresh it while open, so a toggled column shows its new state
  useEffect(() => {
    if (dropdowner.getState().get()?.id === id) dropdowner.getState().update({ content });
  });

  if (!sections.length) return null;

  const open = () => dropdowner.getState().create(content, { id, triggerRef, align: 'end', kind: 'menu', popupClassName: 'min-w-56' });

  return (
    <TooltipButton toolTipContent={t('c:view')}>
      <Button
        ref={triggerRef}
        data-view-menu
        variant={highlight ? 'brand' : isPhone ? 'ghost' : 'outline'}
        className="data-dropdowner-active:bg-accent relative flex"
        onClick={open}
      >
        {hasHidden && <StatusDot variant="brand" pulse={false} className="absolute -top-1 -right-1 z-10" />}
        <SlidersHorizontalIcon />
        <span className={value ? 'sr-only' : 'max-xl:sr-only'}>{t('c:view')}</span>
        {value && <span className="tabular-nums">{value}</span>}
        {hasHidden && <span className="sr-only">{t('c:columns_hidden')}</span>}
        {highlight && <span className="sr-only">{highlight}</span>}
      </Button>
    </TooltipButton>
  );
}
