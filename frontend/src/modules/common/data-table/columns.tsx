// review:unreviewed

import { BoxIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import type { BreakpointKey } from '~/hooks/use-breakpoints';
import type { TKey } from '~/lib/i18n-locales';
import { cellValue } from '~/modules/common/data-grid/utils/cell-value';
import { type EllipsisOption, type EllipsisRow, TableEllipsis } from '~/modules/common/data-table/table-ellipsis';
import type { TableColumn } from '~/modules/common/data-table/types';
import { DateTooltip } from '~/modules/common/date-tooltip';
import type { IconComponent } from '~/modules/common/icons/types';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { ShortCount } from '~/modules/common/short-count';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { dateShort, dateStamp } from '~/utils/format-date';
import { upperFirst } from '~/utils/upper-first';

/** Label inside a `cell` Button: the underline follows the button's hover and press. */
export function CellLabel({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      className={cn('link-decoration truncate group-hover/cell-button:underline group-active/cell-button:decoration-current', className)}
      {...props}
    />
  );
}

type DateValue = string | Date | null | undefined;

interface DateColumnOptions<T> {
  name: string;
  sortable?: boolean;
  /** Null shows the column at every width */
  minBreakpoint?: BreakpointKey | null;
  hidden?: boolean;
  get?: (row: T) => DateValue;
}

/** Short relative date with the exact moment on hover; exports write the full date. */
export const dateColumn = <T,>(
  key: string,
  {
    name,
    sortable = true,
    minBreakpoint = 'md',
    hidden,
    get = (row) => {
      const value = cellValue(row, key);
      return typeof value === 'string' || value instanceof Date ? value : null;
    },
  }: DateColumnOptions<T>,
): TableColumn<T> => ({
  key,
  name,
  ...(sortable && { sortable, sortDescendingFirst: true }),
  hidden,
  ...(minBreakpoint && { minBreakpoint }),
  minWidth: 120,
  placeholderValue: '-',
  renderCell: ({ row }) => {
    const date = get(row);
    return date && <DateTooltip date={date}>{upperFirst(dateShort(date, appConfig.listDatePrecision))}</DateTooltip>;
  },
  exportValue: (row) => {
    const date = get(row);
    return date && dateStamp(date);
  },
});

interface CountColumnOptions<T> {
  name: string;
  icon?: IconComponent;
  hidden?: boolean;
  get: (row: T) => number | null | undefined;
}

/** A `ShortCount` whose header turns to its icon when slim; exports give the exact number. */
export const countColumn = <T,>(key: string, { name, icon = BoxIcon, hidden, get }: CountColumnOptions<T>): TableColumn<T> => ({
  key,
  name,
  icon,
  hidden,
  minBreakpoint: 'md',
  minWidth: 60,
  maxWidth: 120,
  placeholderValue: '-',
  renderCell: ({ row }) => {
    const count = get(row);
    return typeof count === 'number' ? <ShortCount value={count} /> : null;
  },
  exportValue: get,
});

interface EmailColumnOptions {
  name: string;
  minBreakpoint?: BreakpointKey;
  resizable?: boolean;
  cellClass?: string;
}

export const emailColumn = <T extends { email?: string | null }>(options: EmailColumnOptions): TableColumn<T> => ({
  key: 'email',
  minWidth: 140,
  resizable: true,
  placeholderValue: '-',
  ...options,
  renderCell: ({ row, tabIndex }) =>
    row.email ? (
      <Button variant="cell" size="cell" tabIndex={tabIndex} className="text-inherit" render={<a href={`mailto:${row.email}`} />}>
        <CellLabel>
          <HighlightText text={row.email} />
        </CellLabel>
      </Button>
    ) : null,
});

export function SrOnlyHeader({ label }: { label: TKey }) {
  const { t } = useTranslation();
  return <span className="sr-only">{t(label)}</span>;
}

export const ellipsisColumn = <T extends EllipsisRow>(
  getOptions: (row: T) => EllipsisOption<T>[],
  { cellClass }: { cellClass?: (row: T) => string | undefined } = {},
): TableColumn<T> => ({
  key: 'ellipsis',
  name: '',
  width: 50,
  // The button takes the cell's whole width
  cellClass: (row) => cn('has-data-dropdowner-active:bg-muted px-0', cellClass?.(row)),
  renderHeaderCell: () => <SrOnlyHeader label="c:actions" />,
  renderCell: ({ row, tabIndex, editCell }) => {
    const options = getOptions(row);
    return options.length ? <TableEllipsis {...{ row, tabIndex, options, editCell }} /> : null;
  },
});
