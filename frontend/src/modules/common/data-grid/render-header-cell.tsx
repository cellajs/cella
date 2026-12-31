// review:unreviewed

import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from 'lucide-react';
import type { RenderHeaderCellProps } from '~/modules/common/data-grid/types';
import { cn } from '~/utils/cn';

export function renderHeaderCell<TRow>({ column, sortDirection }: RenderHeaderCellProps<TRow>) {
  const { icon: Icon } = column;
  const SortIcon = sortDirection === 'DESC' ? ArrowDownIcon : sortDirection === 'ASC' ? ArrowUpIcon : ChevronsUpDownIcon;

  if (!Icon) {
    if (!column.sortable) return <div className="truncate">{column.name}</div>;

    return (
      <div className="group flex cursor-pointer items-center gap-2">
        <span className="truncate">{column.name}</span>
        <SortIcon className="size-4 opacity-70 group-hover:opacity-100" />
      </div>
    );
  }

  // Only an icon header is a container: zero intrinsic width would leave the name out of a column's fit-to-content.
  return (
    <div className="@container w-full min-w-0">
      <div
        className={cn('dg-slim-header group flex min-w-0 items-center', column.sortable && 'cursor-pointer')}
        style={{
          '--dg-name-length': typeof column.name === 'string' ? column.name.length : 0,
          '--dg-sort-width': column.sortable ? '1.5rem' : '0px',
        }}
      >
        <Icon data-slim-icon aria-hidden className="h-4 shrink-0" />
        <span data-slim-name className="truncate">
          {column.name}
        </span>
        {column.sortable && <SortIcon className="ms-2 size-4 shrink-0 opacity-70 group-hover:opacity-100" />}
      </div>
    </div>
  );
}
