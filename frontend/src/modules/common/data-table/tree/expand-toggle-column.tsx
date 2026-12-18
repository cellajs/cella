// review:unreviewed

import type { TreeRow } from '~/modules/common/data-table/tree/build-tree';
import { ExpandToggle } from '~/modules/common/data-table/tree/expand-toggle';
import type { TableColumn } from '~/modules/common/data-table/types';
import { cn } from '~/utils/cn';

interface ExpandToggleColumnOptions {
  onToggle: (id: string) => void;
  /** In px, the grid's `rowHeight` */
  rowHeight: number;
  /** Max nesting depth, inclusive; rows at `maxDepth - 1` take a "deepest" visual. */
  maxDepth?: number;
}

/** Toggle column of a tree, for rows from `useTreeRows`. */
export const expandToggleColumn = <TRow extends TreeRow<{ id: string }>>({
  onToggle,
  rowHeight,
  maxDepth,
}: ExpandToggleColumnOptions): TableColumn<TRow> => ({
  key: 'expand-toggle-column',
  name: '',
  width: 36,
  minWidth: 36,
  maxWidth: 36,
  cellClass: (row) =>
    cn(
      'justify-center p-0',
      row._hasChildren &&
        'aria-selected:[&_[data-slot=expand-toggle]]:ring-ring aria-selected:[&_[data-slot=expand-toggle]]:ring-offset-background aria-selected:outline-hidden aria-selected:[&_[data-slot=expand-toggle]]:ring-2 aria-selected:[&_[data-slot=expand-toggle]]:ring-offset-2',
    ),
  renderCell: ({ row, tabIndex }) => (
    <ExpandToggle
      isExpanded={row._isExpanded}
      hasChildren={row._hasChildren}
      rowHeight={rowHeight}
      depth={row._depth}
      isLastChild={row._isLastChild}
      parentIsLastChild={row._parentIsLastChild}
      joinsToggleAbove={row._joinsToggleAbove}
      joinsToggleBelow={row._joinsToggleBelow}
      maxDepth={maxDepth}
      tabIndex={tabIndex}
      onToggle={() => onToggle(row.id)}
    />
  ),
});
