// review status:unreviewed

import type { ActiveModes, CalculatedColumn, Column, ColumnMergeRule, ColumnWidth, GridMode } from '../types';

/** Later modes win per overridden property. */
const modePrecedence: readonly GridMode[] = ['compact', 'mobile'];

/** Height in pixels of an occupied top or bottom slot row in a host cell. */
const slotRowHeight = 26;

interface ResolvedWidthOverrides {
  width?: ColumnWidth;
  minWidth?: number;
  maxWidth?: number;
}

export function resolveModeOverrides<R, SR>(column: Column<R, SR>, activeModes: ActiveModes): ResolvedWidthOverrides {
  const resolved: ResolvedWidthOverrides = {};
  for (const mode of modePrecedence) {
    if (!activeModes[mode]) continue;
    const overrides = column.modes?.[mode];
    if (!overrides) continue;
    if (overrides.width != null) resolved.width = overrides.width;
    if (overrides.minWidth != null) resolved.minWidth = overrides.minWidth;
    if (overrides.maxWidth != null) resolved.maxWidth = overrides.maxWidth;
  }
  return resolved;
}

/** Aligns the host header's name over the cell's main content; `undefined` while a left slot sizes to its content. */
export function getMergedHeaderPadding<R, SR>(column: CalculatedColumn<R, SR>): string | undefined {
  const left = column.mergedSlots?.left;
  if (!left?.length || left.some(({ width }) => width == null)) return undefined;
  const widths = left.map(({ width }) => (typeof width === 'number' ? `${width}px` : width));
  return `calc(var(--spacing) * 2 * ${left.length + 1} + ${widths.join(' + ')})`;
}

export function resolveMergeRule<R, SR>(column: Column<R, SR>, activeModes: ActiveModes): ColumnMergeRule | undefined {
  for (let i = modePrecedence.length - 1; i >= 0; i--) {
    const mode = modePrecedence[i];
    if (!activeModes[mode]) continue;
    const merge = column.modes?.[mode]?.merge;
    if (merge != null) return merge;
  }
  return undefined;
}

const warnedMergeKeys = new Set<string>();

export function warnInvalidMergeRule(columnKey: string, into: string): void {
  if (!import.meta.env.DEV) return;
  const pair = `${columnKey}→${into}`;
  if (warnedMergeKeys.has(pair)) return;
  warnedMergeKeys.add(pair);
  console.warn(
    `[DataGrid] merge rule on column "${columnKey}" is inactive: host column "${into}" is not a grid column at the current breakpoint/mode. Falling back to normal visibility.`,
  );
}

/** Left and right slots render inline and add no row height. */
export function computeMergedSlotExtraHeight<R, SR>(columns: readonly CalculatedColumn<R, SR>[]): number {
  let extra = 0;
  for (const column of columns) {
    const slots = column.mergedSlots;
    if (slots == null) continue;
    const height = (slots.top.length > 0 ? slotRowHeight : 0) + (slots.bottom.length > 0 ? slotRowHeight : 0);
    extra = Math.max(extra, height);
  }
  return extra;
}
