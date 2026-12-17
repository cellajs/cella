// review:unreviewed

import type { CSSProperties } from 'react';
import type { CalculatedColumn } from '~/modules/common/data-grid/types';
import { resolveWrapTextLines } from '~/modules/common/data-grid/utils/wrap-text-utils';
import { cn } from '~/utils/cn';

export function getCellStyle<TRow>(column: CalculatedColumn<TRow>): CSSProperties {
  const wrapLines = resolveWrapTextLines(column.wrapText);
  return {
    gridColumnStart: column.idx + 1,
    ...(wrapLines > 0 ? { '--dg-wrap-text-lines': String(wrapLines) } : undefined),
  };
}

/** A body cell rings while it holds focus, also after a click: arrow keys continue from that cell. */
export const bodyCellFocusRing = 'focus-ring:focus-within:outline-2 focus-ring:focus-within:outline-solid';

/** Only the keyboard rings a header: a header click sorts and moves no cell. */
export const headerCellFocusRing =
  'focus-ring:focus-visible:outline-2 focus-ring:focus-visible:outline-solid focus-ring:has-focus-visible:outline-2 focus-ring:has-focus-visible:outline-solid';

export function getCellClassname<TRow>(column: CalculatedColumn<TRow>, ...extraClasses: Parameters<typeof cn>): string {
  const wrapLines = resolveWrapTextLines(column.wrapText);
  // A merge target clamps only its main-content wrapper: `display: -webkit-box` on a slot wrapper breaks its flex layout.
  const hasMergedSlots = column.mergedSlots != null;
  const textOverflow =
    wrapLines === 0
      ? 'whitespace-nowrap overflow-clip text-ellipsis'
      : // An unlimited wrap clamps no child: the clamp's overflow would cut the focus ring of a control in the cell
        column.wrapText === true
        ? 'whitespace-pre-line overflow-hidden'
        : hasMergedSlots
          ? 'whitespace-pre-line overflow-hidden [&_[data-tile-main]>*]:line-clamp-[var(--dg-wrap-text-lines,none)] [&_[data-tile-main]>*]:text-ellipsis [&_[data-tile-main]>*]:py-0!'
          : 'whitespace-pre-line overflow-hidden [&>*]:line-clamp-[var(--dg-wrap-text-lines,none)] [&>*]:text-ellipsis [&>*]:py-0!';
  return cn(
    `dg-cell group/cell border-border relative flex items-center border-t-[0.05rem] bg-inherit px-2 py-0 outline-hidden ${textOverflow}`,
    'sm:group-hover/row:bg-hover',
    'outline-ring -outline-offset-2',
    ...extraClasses,
  );
}
