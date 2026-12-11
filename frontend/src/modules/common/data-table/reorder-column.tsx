// review status:unreviewed

import { GripVerticalIcon } from 'lucide-react';
import { useContext } from 'react';
import { RowDragHandleContext } from '~/modules/common/data-grid/row-drag';
import { SrOnlyHeader } from '~/modules/common/data-table/columns';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';
import { ReorderHandle, type ReorderPosition } from '~/modules/common/reorder-handle/reorder-handle';
import { cn } from '~/utils/cn';

interface ReorderColumnOptions<TRow> {
  /** Lets focus follow the row to its new place. */
  getId: (row: TRow) => string;
  getName: (row: TRow) => string;
  /** Moves the row at `rowIdx` one place and persists the move. */
  onMove: (rowIdx: number, step: -1 | 1) => void;
  rowCount: number;
  /** For a tree: the row's place among its siblings. */
  getPosition?: (rowIdx: number) => ReorderPosition;
  /** For a tree: outdents (-1) or indents (1) the row and returns its new place, or null. */
  onShift?: (rowIdx: number, direction: -1 | 1) => ReorderPosition | null;
  /** A row without a grip cannot be moved. */
  hasGrip?: (row: TRow) => boolean;
  cellClass?: string;
}

/** Grip column: a drag calls the grid's `onRowReorder`; the arrow keys and the move menu call `onMove`. */
export const reorderColumn = <TRow,>({
  getId,
  getName,
  onMove,
  rowCount,
  getPosition,
  onShift,
  hasGrip,
  cellClass,
}: ReorderColumnOptions<TRow>): ColumnOrColumnGroup<TRow> => ({
  key: 'reorder',
  name: '',
  width: 36,
  maxWidth: 36,
  // The grip draws its own ring
  cellClass: cn('focus-ring:has-focus:outline-hidden justify-center', cellClass),
  rowDragHandle: true,
  renderHeaderCell: () => <SrOnlyHeader label="c:order" />,
  renderCell: ({ row, rowIdx, tabIndex }) => {
    if (hasGrip && !hasGrip(row)) return null;
    const { index, total } = getPosition?.(rowIdx) ?? { index: rowIdx, total: rowCount };
    return (
      <ReorderCell
        id={getId(row)}
        name={getName(row)}
        index={index}
        total={total}
        tabIndex={tabIndex}
        onMove={(step) => onMove(rowIdx, step)}
        onShift={onShift && ((direction) => onShift(rowIdx, direction))}
      />
    );
  },
});

interface ReorderCellProps extends ReorderPosition {
  id: string;
  name: string;
  tabIndex: number;
  onMove: (step: -1 | 1) => void;
  onShift?: (direction: -1 | 1) => ReorderPosition | null;
}

function ReorderCell(props: ReorderCellProps) {
  const registerHandle = useContext(RowDragHandleContext);
  return (
    <ReorderHandle
      {...props}
      ref={registerHandle}
      // A click's focus shows the ring: the grip takes the arrow keys. `outline-solid` undoes `outline-hidden`.
      className="text-muted-foreground hover:bg-hover hover:text-foreground focus-ring:focus:outline-2 focus-ring:focus:outline-ring focus-ring:focus:outline-solid focus-ring:focus:outline-offset-2 focus:bg-accent/50 focus:text-foreground data-popup-open:bg-accent/50 data-popup-open:text-foreground flex size-7 cursor-grab items-center justify-center rounded-sm outline-hidden active:cursor-grabbing"
    >
      <GripVerticalIcon className="size-3.5" />
    </ReorderHandle>
  );
}
