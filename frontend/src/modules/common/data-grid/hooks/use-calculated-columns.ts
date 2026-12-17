// review:unreviewed

import { type BreakpointKey, isBreakpointWithin } from '~/hooks/use-breakpoints';
import { renderValue } from '~/modules/common/data-grid/cell-renderers/render-value';
import { clampColumnWidth } from '~/modules/common/data-grid/hooks/use-column-widths';
import { renderHeaderCell } from '~/modules/common/data-grid/render-header-cell';
import type { ActiveModes, CalculatedColumn, Column, ColumnMergeRule, ColumnWidth } from '~/modules/common/data-grid/types';
import { resolveMergeRule, resolveModeOverrides, warnInvalidMergeRule } from '~/modules/common/data-grid/utils/merge-utils';

type MutableCalculatedColumn<TRow> = { -readonly [P in keyof CalculatedColumn<TRow>]: CalculatedColumn<TRow>[P] };

const defaultColumnWidth = 'auto';
const defaultColumnMinWidth = 50;
/** Fits a slim sortable header's icon and sort chevrons side by side (size-4, gap-2) inside the cell's px-2. */
const sortableIconMinWidth = 56;

interface CalculatedColumnsArgs<TRow> {
  rawColumns: readonly Column<TRow>[];
  getColumnWidth: (column: CalculatedColumn<TRow>) => ColumnWidth;
  currentBreakpoint: BreakpointKey;
  activeModes: ActiveModes;
}

function calculateColumns<TRow>(
  rawColumns: readonly Column<TRow>[],
  currentBreakpoint: BreakpointKey,
  activeModes: ActiveModes,
): readonly CalculatedColumn<TRow>[] {
  // Resizing is of no use on touch devices.
  const isMobile = currentBreakpoint === 'xs' || currentBreakpoint === 'sm';
  const columns: MutableCalculatedColumn<TRow>[] = [];
  const slotColumns: { column: MutableCalculatedColumn<TRow>; rule: ColumnMergeRule }[] = [];

  const isVisibleAtBreakpoint = (column: Column<TRow>) => isBreakpointWithin(currentBreakpoint, column.minBreakpoint, column.maxBreakpoint);

  // A merge applies only to a visible, unmerged merge target; a column with an invalid rule stays in the grid.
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

    // Merged columns skip the breakpoint check: they move into their merge target's cell.
    const mergeRule = validMerges.get(rawColumn.key);
    if (mergeRule == null && !isVisibleAtBreakpoint(rawColumn)) continue;

    const overrides = resolveModeOverrides(rawColumn, activeModes);
    const sortable = rawColumn.sortable ?? false;
    const minWidth = overrides.minWidth ?? rawColumn.minWidth ?? defaultColumnMinWidth;

    const column: MutableCalculatedColumn<TRow> = {
      ...rawColumn,
      idx: 0,
      focusable: rawColumn.focusable ?? true,
      width: overrides.width ?? rawColumn.width ?? defaultColumnWidth,
      minWidth: rawColumn.icon && sortable ? Math.max(minWidth, sortableIconMinWidth) : minWidth,
      maxWidth: overrides.maxWidth ?? rawColumn.maxWidth ?? undefined,
      sortable,
      resizable: isMobile ? false : (rawColumn.resizable ?? false),
      renderCell: rawColumn.renderCell ?? renderValue,
      renderHeaderCell: rawColumn.renderHeaderCell ?? renderHeaderCell,
    };

    if (mergeRule != null) slotColumns.push({ column, rule: mergeRule });
    else columns.push(column);
  }

  columns.forEach((column, idx) => {
    column.idx = idx;
  });

  // Every merge target is in `columns`: invalid rules were dropped above.
  if (slotColumns.length > 0) {
    const slotsByTarget = new Map<string, typeof slotColumns>();
    for (const slot of slotColumns) {
      const targetSlots = slotsByTarget.get(slot.rule.into);
      if (targetSlots) targetSlots.push(slot);
      else slotsByTarget.set(slot.rule.into, [slot]);
    }
    for (const target of columns) {
      const targetSlots = slotsByTarget.get(target.key);
      if (!targetSlots) continue;
      target.mergedSlots = targetSlots.map(({ column, rule }) => {
        // Slot columns share the merge target's idx to keep row-change metadata in bounds.
        column.idx = target.idx;
        return { column, width: rule.width };
      });
    }
  }

  return columns;
}

function getTemplateColumns<TRow>(
  columns: readonly CalculatedColumn<TRow>[],
  getColumnWidth: (column: CalculatedColumn<TRow>) => ColumnWidth,
): readonly string[] {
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
}

export function useCalculatedColumns<TRow>({ rawColumns, getColumnWidth, currentBreakpoint, activeModes }: CalculatedColumnsArgs<TRow>) {
  const columns = calculateColumns(rawColumns, currentBreakpoint, activeModes);
  return { columns, templateColumns: getTemplateColumns(columns, getColumnWidth) };
}
