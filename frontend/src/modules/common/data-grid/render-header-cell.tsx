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
      <div className={cn('group flex min-w-0 items-center gap-2', column.sortable && 'cursor-pointer')}>
        <Icon data-slim-icon aria-hidden className="hidden size-4 shrink-0 @max-[6rem]:block" />
        <span className="truncate @max-[6rem]:sr-only">{column.name}</span>
        {column.sortable && <SortIcon className="size-4 shrink-0 opacity-70 group-hover:opacity-100" />}
      </div>
    </div>
  );
}
