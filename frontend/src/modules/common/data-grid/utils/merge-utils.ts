// review:unreviewed

import type { ActiveModes, CalculatedColumn, Column, ColumnMergeRule, ColumnWidth, GridMode } from '~/modules/common/data-grid/types';

/** Later modes win per overridden property. */
const modePrecedence: readonly GridMode[] = ['compact', 'mobile'];

interface ResolvedWidthOverrides {
  width?: ColumnWidth;
  minWidth?: number;
  maxWidth?: number;
}

export function resolveModeOverrides<TRow>(column: Column<TRow>, activeModes: ActiveModes): ResolvedWidthOverrides {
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

/** Aligns the merge target header's name over the cell's main content; `undefined` while a slot sizes to its content. */
export function getMergedHeaderPadding<TRow>(column: CalculatedColumn<TRow>): string | undefined {
  const slots = column.mergedSlots;
  if (!slots?.length || slots.some(({ width }) => width == null)) return undefined;
  const widths = slots.map(({ width }) => (typeof width === 'number' ? `${width}px` : width));
  return `calc(var(--spacing) * 2 * ${slots.length + 1} + ${widths.join(' + ')})`;
}

export function resolveMergeRule<TRow>(column: Column<TRow>, activeModes: ActiveModes): ColumnMergeRule | undefined {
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
    `[DataGrid] merge rule on column "${columnKey}" is inactive: merge target "${into}" is not a grid column at the current breakpoint/mode. Falling back to normal visibility.`,
  );
}
