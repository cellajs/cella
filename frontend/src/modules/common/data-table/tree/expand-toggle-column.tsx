// review status:unreviewed

import { RenderExpandToggle } from '~/modules/common/data-grid/cell-renderers';
import type { TreeRow } from '~/modules/common/data-table/tree/build-tree';
import { useTreeContext } from '~/modules/common/data-table/tree/tree-context';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';
import { cn } from '~/utils/cn';

type AnyTreeRow = TreeRow<{ id: string }>;

/** Separate component so `useTreeContext()` runs inside a React render, not in the renderCell callback. */
function ExpandToggleCell({ row, tabIndex }: { row: AnyTreeRow; tabIndex: number }) {
  const { onToggle, rowHeight, maxDepth } = useTreeContext();
  return (
    <RenderExpandToggle
      expanded={row._isExpanded}
      hasChildren={row._hasChildren}
      rowHeight={rowHeight}
      depth={row._depth}
      isLastChild={row._isLastChild}
      parentIsLastChild={row._parentIsLastChild}
      maxDepth={maxDepth}
      tabIndex={tabIndex}
      onToggle={() => onToggle(row.id)}
    />
  );
}

const column: ColumnOrColumnGroup<AnyTreeRow> = {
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
  renderCell: ({ row, tabIndex }) => <ExpandToggleCell row={row} tabIndex={tabIndex} />,
};

/** Needs a `TreeProvider` above it and rows from `useTreeRows`. */
// biome-ignore lint/suspicious/noExplicitAny: column is structurally compatible with any TreeRow<T>; the cast keeps consumers from needing a factory.
export const ExpandToggleColumn = column as ColumnOrColumnGroup<any>;
