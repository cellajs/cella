// review:unreviewed

import type { ComponentProps, Key, MouseEvent, ReactElement, ReactNode } from 'react';
import type { BreakpointKey } from '~/hooks/use-breakpoints';
import type { IconComponent } from '~/modules/common/icons/types';

export type GridMode = 'compact' | 'mobile';

export type ActiveModes = Readonly<Record<GridMode, boolean>>;

/** While its mode is active, the column renders left of the merge target's cell content, in column order: no track, header or focus of its own. */
export interface ColumnMergeRule {
  /** Key of the merge target, which must be visible and not merged itself. */
  readonly into: string;
  /** Pixels or a CSS length; the merge target's header moves past the slots only when each of them sets a width. */
  readonly width?: number | string;
}

/** The type admits only numeric percentages: a CSS keyword inside `clamp()` voids the grid's whole track list. */
export type ColumnWidth = number | `${number}%` | 'auto';

interface ColumnModeOverrides {
  readonly width?: ColumnWidth;
  readonly minWidth?: number;
  readonly maxWidth?: number;
  readonly merge?: ColumnMergeRule;
}

interface MergedSlot<TRow> {
  readonly column: CalculatedColumn<TRow>;
  readonly width?: number | string;
}

export type MergedSlots<TRow> = readonly MergedSlot<TRow>[];

export interface Position {
  readonly idx: number;
  readonly rowIdx: number;
}

interface EstimateLinesContext {
  /** The column's rendered width in pixels. */
  readonly width: number;
}

export interface Column<TRow> {
  readonly name: string | ReactElement;
  /** Shown in place of the name in a header too narrow for it; a string name moves to the header's tooltip. */
  readonly icon?: IconComponent;
  readonly key: string;
  /** Excludes the column at every breakpoint. */
  readonly hidden?: boolean;
  /** A number is pixels; `'auto'` shares the free width in proportion to `minWidth`. @default 'auto' */
  readonly width?: ColumnWidth;
  /** Minimum column width in pixels. @default 50 */
  readonly minWidth?: number;
  /** Maximum column width in pixels: it caps a number, a percentage and a drag, and an `'auto'` track ignores it. */
  readonly maxWidth?: number;
  readonly cellClass?: string | ((row: TRow) => string | undefined);
  readonly headerCellClass?: string;

  /** Without it the cell shows the row field under `key`, which holds text or a number. */
  readonly renderCell?: (props: RenderCellProps<TRow>) => ReactNode;
  readonly renderHeaderCell?: (props: RenderHeaderCellProps<TRow>) => ReactNode;

  /** Setting it makes the column editable: a click, Enter, F2 or a typed key opens the editor. */
  readonly renderEditCell?: (props: RenderEditCellProps<TRow>) => ReactNode;
  /** Turns editing off per row; a column without `renderEditCell` is never editable. */
  readonly editable?: boolean | ((row: TRow) => boolean);
  readonly resizable?: boolean;
  readonly sortable?: boolean;
  /** Makes the column's cells row drag sources; every column stays a drop target. */
  readonly rowDragHandle?: boolean;
  readonly sortDescendingFirst?: boolean;
  /** Muted text shown when `renderCell` returns null or undefined. */
  readonly placeholderValue?: string;
  /** When false, Tab and arrow keys skip this column. @default true */
  readonly focusable?: boolean;
  /** Excludes the column below this viewport breakpoint. */
  readonly minBreakpoint?: BreakpointKey;
  /** Excludes the column above this breakpoint. */
  readonly maxBreakpoint?: BreakpointKey;

  /** A number clamps the wrapped lines and `true` clamps none; the row grows past its base height. */
  readonly wrapText?: number | boolean;
  /** Overrides the newline-counting row height heuristic, e.g. with {@link estimateWrappedLines}. */
  readonly estimateLines?: (row: TRow, ctx: EstimateLinesContext) => number;
  /** Mobile wins over compact, and a missing merge target disables the merge. */
  readonly modes?: Partial<Record<GridMode, ColumnModeOverrides>>;
  readonly editorOptions?: {
    /** Cursor of an editable cell: a pointer for `'select'`, a text cursor otherwise. */
    readonly editorType?: 'text' | 'select';
    /** For a cell whose click does something else, such as follow its link: only F2 and `editCell` open the editor. @default false */
    readonly byCommand?: boolean;
    /** Keeps the cell content visible while editing, for an editor outside the grid. @default false */
    readonly displayCellContent?: boolean;
    /** Commit changes when clicking outside the cell. @default true */
    readonly commitOnOutsideClick?: boolean;
  };
}

export interface CalculatedColumn<TRow> extends Column<TRow> {
  readonly idx: number;
  readonly width: ColumnWidth;
  readonly minWidth: number;
  readonly maxWidth: number | undefined;
  readonly resizable: boolean;
  readonly sortable: boolean;
  readonly focusable: boolean;
  readonly renderCell: (props: RenderCellProps<TRow>) => ReactNode;
  readonly renderHeaderCell: (props: RenderHeaderCellProps<TRow>) => ReactNode;
  /** Columns merged in by an active `modes` rule. Set only on merge targets; merged columns leave the grid's columns. */
  readonly mergedSlots?: MergedSlots<TRow>;
}

export interface RenderCellProps<TRow> {
  column: CalculatedColumn<TRow>;
  row: TRow;
  rowIdx: number;
  isCellEditable: boolean;
  /** Pass to every focusable control in the cell; otherwise each row adds a Tab stop to the grid. */
  tabIndex: number;
  onRowChange: (row: TRow) => void;
  /** Opens the editor of this row's cell in another column, such as from the row's menu. */
  editCell: (columnKey: string) => void;
}

export interface RenderEditCellProps<TRow> {
  column: CalculatedColumn<TRow>;
  row: TRow;
  rowIdx: number;
  onRowChange: (row: TRow, commitChanges?: boolean) => void;
  onClose: (commitChanges?: boolean, shouldFocusCell?: boolean) => void;
}

export interface RenderHeaderCellProps<TRow> {
  column: CalculatedColumn<TRow>;
  sortDirection: SortDirection | undefined;
  priority: number | undefined;
  tabIndex: number;
}

interface BaseCellRendererProps<TRow> {
  onCellClick?: CellMouseEventHandler<TRow>;
  rowIdx: number;
  activateCell: (position: Position, options?: ActivateCellOptions) => void;
  editCell: (row: TRow, columnKey: string) => void;
  updateRow: (row: TRow, edit: CellEdit) => void;
}

export interface CellRendererProps<TRow> extends BaseCellRendererProps<TRow>, Pick<ComponentProps<'div'>, 'ref' | 'className'> {
  column: CalculatedColumn<TRow>;
  row: TRow;
  isCellActive: boolean;
}

interface CellMouseArgs<TRow> {
  column: CalculatedColumn<TRow>;
  row: TRow;
  rowIdx: number;
}

export type CellMouseEventHandler<TRow> = (args: CellMouseArgs<TRow>, event: MouseEvent<HTMLDivElement>) => void;

interface BaseRenderRowProps<TRow> extends BaseCellRendererProps<TRow>, Omit<ComponentProps<'div'>, 'children'> {
  viewportColumns: readonly CalculatedColumn<TRow>[];
  rowIdx: number;
  activeCellIdx: number | undefined;
  isRowSelectionDisabled: boolean;
  isRowSelected: boolean;
  selectRow: (row: TRow, checked: boolean, isShiftClick: boolean) => void;
  gridRowStart: number;
}

export interface RenderRowProps<TRow> extends BaseRenderRowProps<TRow> {
  row: TRow;
  /** Reserved row height in pixels; cells read it from `--dg-row-height`, and wrapping text may outgrow it. */
  height: number;
  animateReorder?: boolean;
  activeCellEditor: ReactElement<RenderEditCellProps<TRow>> | undefined;
  renderCell: (key: Key, props: CellRendererProps<TRow>) => ReactNode;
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

/** Where an edited row was edited; a merged column reports its own key. */
export interface CellEdit {
  columnKey: string;
  rowIdx: number;
}

export interface SortColumn {
  readonly columnKey: string;
  readonly direction: SortDirection;
}

/** The checked rows by their `rowKeyGetter` key, and the handler that replaces them. */
export interface GridSelection {
  rowKeys: ReadonlySet<string>;
  onChange: (rowKeys: Set<string>) => void;
}

export type CellNavigationMode = 'NONE' | 'CHANGE_ROW';
type SortDirection = 'ASC' | 'DESC';

export interface ActivateCellOptions {
  openEditor?: boolean;
  shouldFocusCell?: boolean;
}

/** Pixel widths by column key; a column without an entry takes its declared width. */
export type ColumnWidths = ReadonlyMap<string, number>;

export type ResizedWidth = number | 'max-content';
