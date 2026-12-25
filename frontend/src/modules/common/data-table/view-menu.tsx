// review:unreviewed

import { CloudOffIcon, DownloadIcon, SlidersHorizontalIcon } from 'lucide-react';
import { type Dispatch, Fragment, type ReactNode, type SetStateAction, useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { isBreakpointWithin, useBreakpointBelow, useCurrentBreakpoint } from '~/hooks/use-breakpoints';
import type { TKey } from '~/lib/i18n-locales';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useViewMenuExport } from '~/modules/common/data-table/view-menu-export';
import { DropdownActionGroup, DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { DropdownSelectItem } from '~/modules/common/dropdowner/dropdown-select-item';
import { DropdownToggleItem } from '~/modules/common/dropdowner/dropdown-toggle-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import type { IconComponent } from '~/modules/common/icons/types';
import type { ResultCount } from '~/modules/common/search/types';
import { StatusDot } from '~/modules/common/status-dot';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { Button } from '~/modules/ui/button';
import type { PageRequest } from '~/query/lists/fetch-all-pages';
import type { ListPage } from '~/query/types';
import { cn } from '~/utils/cn';

export interface ViewMenuSort {
  options: readonly { label: TKey; value: string; icon: IconComponent }[];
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

export interface ViewMenuProps<TRow extends object> {
  sort?: ViewMenuSort;
  columns?: TableColumn<TRow>[];
  setColumns?: Dispatch<SetStateAction<TableColumn<TRow>[]>>;
  /** A person hid a column its definition shows, which the button's dot marks. */
  hidesDefaultColumn?: boolean;
  /** A CSV export shows only with `columns`, which name what it writes. */
  export?: ViewMenuExport<TRow>;
  /** App rows before the built-in sections, such as a period. */
  lead?: ReactNode;
  /** Short text the button shows in place of its label, such as the period "14d". */
  value?: string;
  /** A state the menu holds that stays on, such as a live follow: the button takes the brand's color, and this text labels it for a screen reader. */
  highlight?: string;
  /** App rows after the built-in sections, made of dropdowner items like `DropdownToggleItem`. */
  children?: ReactNode;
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
  const exporter = useViewMenuExport(exportOptions, columns);
  const breakpoint = useCurrentBreakpoint();
  const isMobile = useBreakpointBelow('sm');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = `view-menu-${useId()}`;

  // Columns without a text name (checkbox, ellipsis) have nothing to list; one this width hides is listed unchecked
  const toggleable = (columns ?? []).filter((column) => typeof column.name === 'string' && column.name);
  const isShown = (column: TableColumn<TRow>) => !column.hidden && isBreakpointWithin(breakpoint, column.minBreakpoint, column.maxBreakpoint);
  const columnsShown = setColumns && toggleable.length > 1;
  const hasHidden = columnsShown && hidesDefaultColumn;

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
            {t(option.label)}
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
            checked={isShown(column)}
            onCheckedChange={() => setColumns((prev) => prev.map((item) => (item.key === column.key ? { ...item, hidden: isShown(item) } : item)))}
          >
            {column.name}
          </DropdownToggleItem>
        ))}
      </DropdownActionGroup>,
    ]);
  }
  if (exporter) {
    sections.push([
      'export',
      <DropdownActionGroup key="export" label={t('c:export')}>
        {exporter.entries.map(({ note, rows, disabled, waits }) => (
          <DropdownActionItem
            key={rows ? 'selected' : 'all'}
            icon={DownloadIcon}
            onSelect={() => exporter.run(rows)}
            loading={exporter.isExporting}
            disabled={disabled}
            // An item that waits for a connection says so in muted text, without the disabled fade
            className={cn(waits && 'text-muted-foreground disabled:opacity-100 data-disabled:opacity-100')}
          >
            <span className="flex flex-col">
              <span className="flex items-center gap-2">
                <span>{exporter.format}</span>
                {note && <span className="text-muted-foreground text-xs">{note}</span>}
              </span>
              {waits && (
                <span className="flex items-center gap-1 text-xs">
                  <CloudOffIcon className="size-3" />
                  {t('c:offline.act')}
                </span>
              )}
            </span>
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
    if (dropdowner.getState().get(id)) dropdowner.getState().update(id, { content });
  });

  if (!sections.length) return null;

  const open = () => dropdowner.getState().create(content, { id, triggerRef, align: 'end', kind: 'menu', popupClassName: 'min-w-56' });

  return (
    <TooltipButton toolTipContent={t('c:view')}>
      <Button
        ref={triggerRef}
        data-view-menu
        variant={highlight ? 'brand' : isMobile ? 'ghost' : 'outline'}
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
