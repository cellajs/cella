// review:unreviewed

import type { CalculatedColumn, Column, Maybe } from '../types';
import { cellValue } from './cell-value';

const wrapTextLineHeight = 20;

/** Vertical cell padding in pixels. */
const wrapTextPadding = 12;

/** Approximate average glyph advance (px) for the grid body font at text-sm. */
const avgCharWidth = 7;

const wrapTextHorizontalPadding = 8;

const defaultMaxLines = 10;

/** Quantize wrapped-row heights to improve grid-track compression and bound scroll jitter. */
const heightTiers = [1, 2, 3, 4] as const;

/** Max wrapped lines; 0 means no wrapping. */
export function resolveWrapTextLines(wrapText: Maybe<number | boolean>): number {
  if (wrapText === true) return defaultMaxLines;
  if (typeof wrapText === 'number' && wrapText >= 1) return Math.max(1, Math.floor(wrapText));
  return 0;
}

/** @public Estimates wrapped lines from text length and rendered width: the estimate follows a resize. */
export function estimateWrappedLines(
  textLength: number,
  width: number,
  charWidth = avgCharWidth,
  horizontalPadding = wrapTextHorizontalPadding,
): number {
  if (textLength <= 0) return 1;
  const usable = width - horizontalPadding;
  if (usable <= 0) return 1;
  const charsPerLine = Math.max(1, Math.floor(usable / charWidth));
  return Math.max(1, Math.ceil(textLength / charsPerLine));
}

function estimateTextLines(value: unknown): number {
  if (value == null) return 1;
  const str = String(value);
  if (str.length === 0) return 1;
  let count = 1;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\n') count++;
  }
  return count;
}

function snapToTier(lines: number): number {
  for (const tier of heightTiers) {
    if (lines <= tier) return tier;
  }
  return heightTiers[heightTiers.length - 1];
}

function tierToHeight(tier: number, baseHeight: number, lineHeight = wrapTextLineHeight, padding = wrapTextPadding): number {
  if (tier <= 1) return baseHeight;
  return Math.max(baseHeight, tier * lineHeight + padding);
}

export function computeWrapTextRowHeight<R>(
  baseHeight: number,
  columns: readonly CalculatedColumn<R, unknown>[],
  row: R,
  getRenderedWidth: (column: CalculatedColumn<R, unknown>) => number,
  lineHeight = wrapTextLineHeight,
  padding = wrapTextPadding,
): number {
  let maxLines = 0;

  for (const column of columns) {
    const cap = resolveWrapTextLines(column.wrapText);
    if (cap === 0) continue;

    const estimated = column.estimateLines
      ? column.estimateLines(row, { width: getRenderedWidth(column) })
      : estimateTextLines(cellValue(row, column.key));
    const clamped = Math.min(estimated, cap);

    if (clamped > maxLines) maxLines = clamped;
  }

  return tierToHeight(snapToTier(maxLines), baseHeight, lineHeight, padding);
}

export const hasWrapTextColumns = <R, SR>(columns: readonly Column<R, SR>[]): boolean =>
  columns.some((col) => resolveWrapTextLines(col.wrapText) > 0);
