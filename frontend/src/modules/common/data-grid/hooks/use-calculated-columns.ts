import { useMemo } from 'react';
import { renderValue } from '../cell-renderers';
import { selectColumnKey } from '../columns';
import { renderHeaderCell } from '../render-header-cell';
import type {
  ActiveModes,
  BreakpointKey,
  CalculatedColumn,
  Column,
  ColumnMergeRule,
  ColumnWidth,
  DefaultColumnOptions,
  MergedSlot,
  TileSide,
} from '../types';
import { breakpointOrder, clampColumnWidth, resolveMergeRule, resolveModeOverrides, warnInvalidMergeRule } from '../utils/grid-utils';

type MutableCalculatedColumn<R, SR> = { -readonly [P in keyof CalculatedColumn<R, SR>]: CalculatedColumn<R, SR>[P] };

const defaultColumnWidth = 'auto';
const defaultColumnMinWidth = 50;
/** Fits a slim sortable header's icon and sort chevrons side by side (size-4, gap-2) inside the cell's px-2. */
const sortableIconMinWidth = 56;
const defaultActiveModes: ActiveModes = { compact: false, mobile: false };

interface CalculatedColumnsArgs<R, SR> {
  rawColumns: readonly Column<R, SR>[];
  defaultColumnOptions: DefaultColumnOptions<R, SR> | undefined | null;
  getColumnWidth: (column: CalculatedColumn<R, SR>) => ColumnWidth;
  currentBreakpoint?: BreakpointKey;
  activeModes?: ActiveModes;
}

export function useCalculatedColumns<R, SR>({
  rawColumns,
  defaultColumnOptions,
  getColumnWidth,
  currentBreakpoint = 'lg',
  activeModes = defaultActiveModes,
}: CalculatedColumnsArgs<R, SR>) {
  const defaultWidth = defaultColumnOptions?.width ?? defaultColumnWidth;
  const defaultMinWidth = defaultColumnOptions?.minWidth ?? defaultColumnMinWidth;
  const defaultMaxWidth = defaultColumnOptions?.maxWidth ?? undefined;
  const defaultRenderCell = defaultColumnOptions?.renderCell ?? renderValue;
  const defaultRenderHeaderCell = defaultColumnOptions?.renderHeaderCell ?? renderHeaderCell;
  const defaultSortable = defaultColumnOptions?.sortable ?? false;
  const defaultResizable = defaultColumnOptions?.resizable ?? false;

  // Resizing is of no use on touch devices.
  const isMobile = currentBreakpoint === 'xs' || currentBreakpoint === 'sm';

  const columns = useMemo(() => {
    const columns: MutableCalculatedColumn<R, SR>[] = [];
    const slotColumns: { column: MutableCalculatedColumn<R, SR>; rule: ColumnMergeRule }[] = [];

    const bp = breakpointOrder[currentBreakpoint];
    const isVisibleAtBreakpoint = (column: Column<R, SR>): boolean => {
      if (column.minBreakpoint && bp < breakpointOrder[column.minBreakpoint]) return false;
      if (column.maxBreakpoint && bp > breakpointOrder[column.maxBreakpoint]) return false;
      return true;
    };

    // A merge applies only to a visible, unmerged host; a column with an invalid rule stays in the grid.
    const validMerges = new Map<string, ColumnMergeRule>();
    {
      const gridKeys = new Set<string>();
      const candidates = new Map<string, ColumnMergeRule>();
      for (const col of rawColumns) {
        if (col.hidden) continue;
        const rule = resolveMergeRule(col, activeModes);
        if (rule != null) candidates.set(col.key, rule);
        else if (isVisibleAtBreakpoint(col)) gridKeys.add(col.key);
      }
      for (const [key, rule] of candidates) {
        if (gridKeys.has(rule.into)) validMerges.set(key, rule);
        else warnInvalidMergeRule(key, rule.into);
      }
    }

    for (const rawColumn of rawColumns) {
      if (rawColumn.hidden) continue;

      // Merged columns skip the breakpoint check: they move into their host cell.
      const mergeRule = validMerges.get(rawColumn.key);
      if (mergeRule == null && !isVisibleAtBreakpoint(rawColumn)) continue;

      const overrides = resolveModeOverrides(rawColumn, activeModes);
      const sortable = rawColumn.sortable ?? defaultSortable;
      const minWidth = overrides.minWidth ?? rawColumn.minWidth ?? defaultMinWidth;

      const column: MutableCalculatedColumn<R, SR> = {
        ...rawColumn,
        idx: 0,
        focusable: rawColumn.focusable ?? true,
        width: overrides.width ?? rawColumn.width ?? defaultWidth,
        minWidth: rawColumn.icon && sortable ? Math.max(minWidth, sortableIconMinWidth) : minWidth,
        maxWidth: overrides.maxWidth ?? rawColumn.maxWidth ?? defaultMaxWidth,
        sortable,
        resizable: isMobile ? false : (rawColumn.resizable ?? defaultResizable),
        renderCell: rawColumn.renderCell ?? defaultRenderCell,
        renderHeaderCell: rawColumn.renderHeaderCell ?? defaultRenderHeaderCell,
      };

      if (mergeRule != null) slotColumns.push({ column, rule: mergeRule });
      else columns.push(column);
    }

    columns.sort(({ key: aKey }, { key: bKey }) => {
      if (aKey === selectColumnKey) return -1;
      if (bKey === selectColumnKey) return 1;
      return 0;
    });

    columns.forEach((column, idx) => {
      column.idx = idx;
    });

    // Every host is in `columns`: invalid rules were dropped above.
    if (slotColumns.length > 0) {
      const slotsByHost = new Map<string, typeof slotColumns>();
      for (const slot of slotColumns) {
        const hostSlots = slotsByHost.get(slot.rule.into);
        if (hostSlots) hostSlots.push(slot);
        else slotsByHost.set(slot.rule.into, [slot]);
      }
      for (const [hostKey, hostSlots] of slotsByHost) {
        const host = columns.find((column) => column.key === hostKey)!;
        hostSlots.sort((a, b) => {
          const orderA = a.rule.order ?? Number.POSITIVE_INFINITY;
          const orderB = b.rule.order ?? Number.POSITIVE_INFINITY;
          return orderA === orderB ? 0 : orderA - orderB;
        });
        const mergedSlots: Record<TileSide, MergedSlot<R, SR>[]> = { top: [], right: [], bottom: [], left: [] };
        for (const { column, rule } of hostSlots) {
          // Slot columns share the host's idx to keep row-change metadata in bounds.
          column.idx = host.idx;
          mergedSlots[rule.side].push({ column, className: rule.className, width: rule.width });
        }
        host.mergedSlots = mergedSlots;
      }
    }

    return columns;
  }, [
    rawColumns,
    defaultWidth,
    defaultMinWidth,
    defaultMaxWidth,
    defaultRenderCell,
    defaultRenderHeaderCell,
    defaultResizable,
    defaultSortable,
    currentBreakpoint,
    isMobile,
    activeModes,
  ]);

  const templateColumns = useMemo((): readonly string[] => {
    const templateColumns: string[] = [];

    let hasFlexColumn = false;
    // The last flexible column a resize pinned
    let lastPinnedIndex = -1;
    let afterPinned = false;

    for (let i = 0; i < columns.length; i++) {
      const column = columns[i];
      const width = getColumnWidth(column);
      const isPinned = width !== column.width;

      if (typeof width === 'number') {
        if (column.width === 'auto') lastPinnedIndex = i;
        templateColumns.push(`${clampColumnWidth(width, column)}px`);
      } else if (width.endsWith('%')) {
        // A `maxWidth` below `minWidth` is ignored, matching `clampColumnWidth`.
        const { minWidth, maxWidth } = column;
        const hasMaxWidth = maxWidth !== undefined && maxWidth >= minWidth;
        templateColumns.push(hasMaxWidth ? `clamp(${minWidth}px, ${width}, ${maxWidth}px)` : `max(${minWidth}px, ${width})`);
      } else {
        // CSS grid minmax distributes remaining space without JS measurement; maxWidth applies only during resize.
        hasFlexColumn = true;
        templateColumns.push(`minmax(${column.minWidth}px, ${column.minWidth}fr)`);
      }

      // Right of a pinned column, a fixed column may shrink to its minimum before the grid overflows.
      if (afterPinned && !isPinned && width !== 'auto') templateColumns[i] = `minmax(${column.minWidth}px, ${templateColumns[i]})`;
      if (isPinned) afterPinned = true;
    }

    // With no flexible column left, the last pinned flexible column grows from its width to fill the grid.
    if (!hasFlexColumn && lastPinnedIndex !== -1) {
      templateColumns[lastPinnedIndex] = `minmax(${templateColumns[lastPinnedIndex]}, 1fr)`;
    } else if (!hasFlexColumn && templateColumns.length > 0) {
      const idx = templateColumns.length - 1;
      const col = columns[idx];
      templateColumns[idx] = `minmax(${col.minWidth}px, ${col.minWidth}fr)`;
    }

    return templateColumns;
  }, [getColumnWidth, columns]);

  return { columns, templateColumns };
}
