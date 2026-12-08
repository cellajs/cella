import type { Key, ReactElement, ReactNode } from 'react';
import type { IconComponent } from '~/modules/common/icons/types';

export type Omit<T, K extends keyof T> = Pick<T, Exclude<keyof T, K>>;

export type Maybe<T> = T | undefined | null;

export type BreakpointKey = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';

/** Where a merged column sits relative to the host cell's content. */
export type TileSide = 'top' | 'right' | 'bottom' | 'left';

export type GridMode = 'compact' | 'mobile';

export type ActiveModes = Readonly<Record<GridMode, boolean>>;

/** While its mode is active, the column renders inside the host cell: no track, header or focus of its own. */
export interface ColumnMergeRule {
  /** Key of the host column, which must be visible and not merged itself. */
  readonly into: string;
  readonly side: TileSide;
  /** Lower first among columns merged to the same side; ties keep column order. */
  readonly order?: Maybe<number>;
  /** Class name(s) for the slot wrapper inside the host cell */
  readonly className?: Maybe<string>;
  /** Pixels or a CSS length; the host's header moves past the left slots only when each of them sets a width. */
  readonly width?: Maybe<number | string>;
}

/** The type admits only numeric percentages: a CSS keyword inside `clamp()` voids the grid's whole track list. */
export type ColumnWidth = number | `${number}%` | 'auto';

export interface ColumnModeOverrides {
  readonly width?: Maybe<ColumnWidth>;
  readonly minWidth?: Maybe<number>;
  readonly maxWidth?: Maybe<number>;
  readonly merge?: Maybe<ColumnMergeRule>;
}

export interface MergedSlot<TRow, TSummaryRow = unknown> {
  readonly column: CalculatedColumn<TRow, TSummaryRow>;
  readonly className?: Maybe<string>;
  readonly width?: Maybe<number | string>;
}

export type MergedSlots<TRow, TSummaryRow = unknown> = Readonly<Record<TileSide, readonly MergedSlot<TRow, TSummaryRow>[]>>;

export interface Position {
  readonly idx: number;
  readonly rowIdx: number;
}

interface EstimateLinesContext {
  /** The column's rendered width in pixels. */
  readonly width: number;
}

export interface Column<TRow, TSummaryRow = unknown> {
  readonly name: string | ReactElement;
  /** Shown in place of the name in a header narrower than 6rem; a string name moves to the header's tooltip. */
  readonly icon?: Maybe<IconComponent>;
  readonly key: string;
  /** Excludes the column at every breakpoint. */
  readonly hidden?: boolean;
  /** A number is pixels; `'auto'` shares the free width in proportion to `minWidth`. @default 'auto' */
  readonly width?: Maybe<ColumnWidth>;
  /** Minimum column width in pixels. @default 50 */
  readonly minWidth?: Maybe<number>;
  /** Maximum column width in pixels: it caps a number, a percentage and a drag, and an `'auto'` track ignores it. */
  readonly maxWidth?: Maybe<number>;
  readonly cellClass?: Maybe<string | ((row: TRow) => Maybe<string>)>;
  readonly headerCellClass?: Maybe<string>;

  readonly renderCell?: Maybe<(props: RenderCellProps<TRow, TSummaryRow>) => ReactNode>;
  readonly renderHeaderCell?: Maybe<(props: RenderHeaderCellProps<TRow, TSummaryRow>) => ReactNode>;

  /** Setting it makes the column editable. */
  readonly renderEditCell?: Maybe<(props: RenderEditCellProps<TRow, TSummaryRow>) => ReactNode>;
  /** Without `renderEditCell`, a text input edits the cell. */
  readonly editable?: Maybe<boolean | ((row: TRow) => boolean)>;
  readonly resizable?: Maybe<boolean>;
  readonly sortable?: Maybe<boolean>;
  /** Makes the column's cells row drag sources; every column stays a drop target. */
  readonly rowDragHandle?: Maybe<boolean>;
  readonly sortDescendingFirst?: Maybe<boolean>;
  /** Muted text shown when `renderCell` returns null or undefined. */
  readonly placeholderValue?: Maybe<string>;
  /** When false, Tab and arrow keys skip this column. @default true */
  readonly focusable?: Maybe<boolean>;
  /** Excludes the column below this breakpoint, judged by the grid's internal breakpoint; keep it static. */
  readonly minBreakpoint?: BreakpointKey;
  /** Excludes the column above this breakpoint. */
  readonly maxBreakpoint?: BreakpointKey;

  /** A number clamps the wrapped lines and `true` clamps none; the row grows past its base height. */
  readonly wrapText?: Maybe<number | boolean>;
  /** Overrides the newline-counting row height heuristic, e.g. with {@link estimateWrappedLines}. */
  readonly estimateLines?: (row: TRow, ctx: EstimateLinesContext) => number;
  /** Mobile wins over compact, and a missing host disables the merge. */
  readonly modes?: Maybe<Partial<Record<GridMode, ColumnModeOverrides>>>;
  readonly editorOptions?: Maybe<{
    /** Cursor of an editable cell: a pointer for `'select'`, a text cursor otherwise. */
    readonly editorType?: Maybe<'text' | 'select'>;
    /** Keeps the cell content visible while editing, for an editor outside the grid. @default false */
    readonly displayCellContent?: Maybe<boolean>;
    /** Commit changes when clicking outside the cell. @default true */
    readonly commitOnOutsideClick?: Maybe<boolean>;
  }>;
}

export interface CalculatedColumn<TRow, TSummaryRow = unknown> extends Column<TRow, TSummaryRow> {
  readonly idx: number;
  readonly width: ColumnWidth;
  readonly minWidth: number;
  readonly maxWidth: number | undefined;
  readonly resizable: boolean;
  readonly sortable: boolean;
  readonly focusable: boolean;
  readonly renderCell: (props: RenderCellProps<TRow, TSummaryRow>) => ReactNode;
  readonly renderHeaderCell: (props: RenderHeaderCellProps<TRow, TSummaryRow>) => ReactNode;
  /** Columns merged in by an active `modes` rule. Set only on host columns; merged columns leave the grid's columns. */
  readonly mergedSlots?: Maybe<MergedSlots<TRow, TSummaryRow>>;
}

/** The name apps import column lists by; the grid has no column groups. */
export type ColumnOrColumnGroup<R, SR = unknown> = Column<R, SR>;

export interface RenderCellProps<TRow, TSummaryRow = unknown> {
  column: CalculatedColumn<TRow, TSummaryRow>;
  row: TRow;
  rowIdx: number;
  isCellEditable: boolean;
  /** Pass to every focusable control in the cell; otherwise each row adds a Tab stop to the grid. */
  tabIndex: number;
  onRowChange: (row: TRow) => void;
}

export interface RenderEditCellProps<TRow, TSummaryRow = unknown> {
  column: CalculatedColumn<TRow, TSummaryRow>;
  row: TRow;
  rowIdx: number;
  onRowChange: (row: TRow, commitChanges?: boolean) => void;
  onClose: (commitChanges?: boolean, shouldFocusCell?: boolean) => void;
}

export interface RenderHeaderCellProps<TRow, TSummaryRow = unknown> {
  column: CalculatedColumn<TRow, TSummaryRow>;
  sortDirection: SortDirection | undefined;
  priority: number | undefined;
  tabIndex: number;
}

interface BaseCellRendererProps<TRow, TSummaryRow = unknown> extends Omit<React.ComponentProps<'div'>, 'children'> {
  onCellClick?: CellMouseEventHandler<TRow, TSummaryRow>;
  rowIdx: number;
  selectCell: (position: Position, options?: SelectCellOptions) => void;
}

export interface CellRendererProps<TRow, TSummaryRow> extends BaseCellRendererProps<TRow, TSummaryRow> {
  column: CalculatedColumn<TRow, TSummaryRow>;
  row: TRow;
  isDraggedOver: boolean;
  isCellSelected: boolean;
  onRowChange: (column: CalculatedColumn<TRow, TSummaryRow>, rowIdx: number, newRow: TRow) => void;
}

export type CellEvent<E extends React.SyntheticEvent<HTMLDivElement>> = E & { preventGridDefault: () => void; isGridDefaultPrevented: () => boolean };

export type CellMouseEvent = CellEvent<React.MouseEvent<HTMLDivElement>>;

export interface CellMouseArgs<TRow, TSummaryRow = unknown> {
  column: CalculatedColumn<TRow, TSummaryRow>;
  row: TRow;
  rowIdx: number;
  selectCell: (enableEditor?: boolean) => void;
}

export type CellMouseEventHandler<R, SR> = Maybe<(args: CellMouseArgs<NoInfer<R>, NoInfer<SR>>, event: CellMouseEvent) => void>;

interface BaseRenderRowProps<TRow, TSummaryRow = unknown> extends BaseCellRendererProps<TRow, TSummaryRow> {
  viewportColumns: readonly CalculatedColumn<TRow, TSummaryRow>[];
  rowIdx: number;
  selectedCellIdx: number | undefined;
  isRowSelectionDisabled: boolean;
  isRowSelected: boolean;
  gridRowStart: number;
}

export interface RenderRowProps<TRow, TSummaryRow = unknown> extends BaseRenderRowProps<TRow, TSummaryRow> {
  row: TRow;
  /** Reserved row height in pixels; cells read it from `--rdg-row-height`, and wrapping text may outgrow it. */
  height: number;
  animateReorder?: boolean;
  selectedCellEditor: ReactElement<RenderEditCellProps<TRow>> | undefined;
  onRowChange: (column: CalculatedColumn<TRow, TSummaryRow>, rowIdx: number, newRow: TRow) => void;
  rowClass: Maybe<(row: TRow, rowIdx: number) => Maybe<string>>;
  renderCell: (key: Key, props: CellRendererProps<TRow, TSummaryRow>) => ReactNode;
}

/** A row's place in its tree, set on each row per the APG treegrid pattern. */
export interface TreeRowAttributes {
  /** 1 for a root row. */
  'aria-level': number;
  /** Whether its child rows show; absent on a row without children. */
  'aria-expanded'?: boolean;
  /** From 1, among the rows with the same parent. */
  'aria-posinset': number;
  'aria-setsize': number;
}

export interface RowsChangeData<R, SR = unknown> {
  indexes: number[];
  column: CalculatedColumn<R, SR>;
}

export interface SelectRowEvent<TRow> {
  row: TRow;
  checked: boolean;
  isShiftClick: boolean;
}

export interface SelectHeaderRowEvent {
  checked: boolean;
}

export interface SortColumn {
  readonly columnKey: string;
  readonly direction: SortDirection;
}

export type CellNavigationMode = 'NONE' | 'CHANGE_ROW';
type SortDirection = 'ASC' | 'DESC';

export interface Renderers<TRow, TSummaryRow> {
  renderCell?: Maybe<(key: Key, props: CellRendererProps<TRow, TSummaryRow>) => ReactNode>;
  renderRow?: Maybe<(key: Key, props: RenderRowProps<TRow, TSummaryRow>) => ReactNode>;
  noRowsFallback?: Maybe<ReactNode>;
}

export interface SelectCellOptions {
  enableEditor?: Maybe<boolean>;
  shouldFocusCell?: Maybe<boolean>;
}

/** Pixel widths by column key; a column without an entry takes its declared width. */
export type ColumnWidths = ReadonlyMap<string, number>;

export type ResizedWidth = number | 'max-content';

export type DefaultColumnOptions<R, SR> = Pick<
  Column<R, SR>,
  'renderCell' | 'renderHeaderCell' | 'width' | 'minWidth' | 'maxWidth' | 'resizable' | 'sortable'
>;
