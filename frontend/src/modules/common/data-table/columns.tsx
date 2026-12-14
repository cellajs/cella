// review:unreviewed

import { BoxIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import type { BreakpointKey } from '~/hooks/use-breakpoints';
import { exportDate } from '~/lib/export';
import type { TKey } from '~/lib/i18n-locales';
import { cellValue } from '~/modules/common/data-grid/utils/cell-value';
import { type EllipsisOption, type EllipsisRow, TableEllipsis } from '~/modules/common/data-table/table-ellipsis';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';
import { DateTooltip } from '~/modules/common/date-tooltip';
import type { IconComponent } from '~/modules/common/icons/types';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { cn } from '~/utils/cn';
import { dateShort } from '~/utils/date-short';
import { formatCount } from '~/utils/format-count';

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
): ColumnOrColumnGroup<T> => ({
  key,
  name,
  ...(sortable && { sortable, sortDescendingFirst: true }),
  hidden,
  ...(minBreakpoint && { minBreakpoint }),
  minWidth: 120,
  placeholderValue: '-',
  renderCell: ({ row }) => {
    const date = get(row);
    const text = dateShort(date, appConfig.listDatePrecision);
    return text && <DateTooltip date={date}>{text}</DateTooltip>;
  },
  exportValue: (row) => exportDate(get(row)),
});

interface CountColumnOptions<T> {
  name: string;
  icon?: IconComponent;
  hidden?: boolean;
  get: (row: T) => number | null | undefined;
}

/** Abbreviated count whose header turns to its icon when slim; hover and exports give the exact number. */
export const countColumn = <T,>(key: string, { name, icon = BoxIcon, hidden, get }: CountColumnOptions<T>): ColumnOrColumnGroup<T> => ({
  key,
  name,
  icon,
  hidden,
  minBreakpoint: 'md',
  minWidth: 60,
  maxWidth: 120,
  renderCell: ({ row }) => {
    const count = get(row);
    const text = typeof count === 'number' ? formatCount(count) : '-';
    const isAbbreviated = typeof count === 'number' && text !== String(count);

    return <span {...(isAbbreviated && { 'data-tooltip': 'true', 'data-tooltip-content': count })}>{text}</span>;
  },
  exportValue: get,
});

interface EmailColumnOptions {
  name: string;
  minBreakpoint?: BreakpointKey;
  resizable?: boolean;
  cellClass?: string;
}

export const emailColumn = <T extends { email?: string | null }>(options: EmailColumnOptions): ColumnOrColumnGroup<T> => ({
  key: 'email',
  minWidth: 140,
  resizable: true,
  placeholderValue: '-',
  ...options,
  renderCell: ({ row, tabIndex }) =>
    row.email ? (
      <a
        href={`mailto:${row.email}`}
        tabIndex={tabIndex}
        draggable={false}
        className="active:press link-reveal hover:text-foreground truncate outline-0 transition-colors"
      >
        <HighlightText text={row.email} />
      </a>
    ) : null,
});

export function SrOnlyHeader({ label }: { label: TKey }) {
  const { t } = useTranslation();
  return <span className="sr-only">{t(label)}</span>;
}

export const ellipsisColumn = <T extends EllipsisRow>(
  getOptions: (row: T) => EllipsisOption<T>[],
  maxBreakpoint?: BreakpointKey,
): ColumnOrColumnGroup<T> => ({
  key: 'ellipsis',
  name: '',
  ...(maxBreakpoint && { maxBreakpoint }),
  width: 32,
  cellClass: 'has-data-dropdowner-active:bg-muted',
  renderHeaderCell: () => <SrOnlyHeader label="c:actions" />,
  renderCell: ({ row, tabIndex }) => {
    const options = getOptions(row);
    return options.length ? <TableEllipsis row={row} tabIndex={tabIndex} options={options} /> : null;
  },
});
