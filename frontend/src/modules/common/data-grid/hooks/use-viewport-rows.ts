// review:unreviewed

const unmeasuredRowCount = 30;

interface ViewportRowsArgs<TRow> {
  rows: readonly TRow[];
  rowHeight: number | ((row: TRow) => number);
  clientHeight: number;
  scrollTop: number;
  enableVirtualization: boolean;
  measured: boolean;
  /** Height a rendered row was measured at; `undefined` positions the row at its estimate. */
  getMeasuredHeight?: (row: TRow, rowIdx: number) => number | undefined;
}

interface RowPosition {
  top: number;
  height: number;
  estimate: number;
}

const emptyRowPosition: RowPosition = { top: 0, height: 0, estimate: 0 };

/** Run-length encodes the track list: rows of equal height share one `repeat()`. */
function buildTemplate(tracks: Iterable<string>) {
  let template = '';
  let run: string | null = null;
  let count = 0;
  const flush = () => {
    if (run === null) return;
    template += count > 1 ? `repeat(${count},${run}) ` : `${run} `;
  };
  for (const track of tracks) {
    if (track === run) {
      count++;
      continue;
    }
    flush();
    run = track;
    count = 1;
  }
  flush();
  return template;
}

/** Row tops and heights: a fixed height computes them, an estimate per row stores them. */
function getRowLayout<TRow>(
  rows: readonly TRow[],
  rowHeight: ViewportRowsArgs<TRow>['rowHeight'],
  getMeasuredHeight: ViewportRowsArgs<TRow>['getMeasuredHeight'],
) {
  if (typeof rowHeight === 'number') {
    return {
      positions: null,
      fixedTemplate: `repeat(${rows.length}, ${rowHeight}px)`,
      totalRowHeight: rowHeight * rows.length,
      getRowTop: (rowIdx: number) => rowIdx * rowHeight,
      getRowHeight: () => rowHeight,
      getRowEstimate: () => rowHeight,
      findRowIdx: (offset: number) => Math.floor(offset / rowHeight),
    };
  }

  // Computing all row heights upfront is an accepted performance cost.
  let totalRowHeight = 0;
  const positions = rows.map((row, rowIdx): RowPosition => {
    const estimate = rowHeight(row);
    const height = getMeasuredHeight?.(row, rowIdx) ?? estimate;
    const position = { top: totalRowHeight, height, estimate };
    totalRowHeight += height;
    return position;
  });

  // Header rows take the position of the closest row.
  const getRowPosition = (rowIdx: number): RowPosition => {
    if (positions.length === 0) return emptyRowPosition;
    return positions[Math.max(0, Math.min(positions.length - 1, rowIdx))];
  };

  return {
    positions,
    fixedTemplate: null,
    totalRowHeight,
    getRowTop: (rowIdx: number) => getRowPosition(rowIdx).top,
    getRowHeight: (rowIdx: number) => getRowPosition(rowIdx).height,
    getRowEstimate: (rowIdx: number) => getRowPosition(rowIdx).estimate,
    findRowIdx(offset: number) {
      let start = 0;
      let end = positions.length - 1;
      while (start <= end) {
        const middle = start + Math.floor((end - start) / 2);
        const currentOffset = positions[middle].top;

        if (currentOffset === offset) return middle;

        if (currentOffset < offset) start = middle + 1;
        else if (currentOffset > offset) end = middle - 1;

        if (start > end) return end;
      }
      return 0;
    },
  };
}

export function useViewportRows<TRow>({
  rows,
  rowHeight,
  clientHeight,
  scrollTop,
  enableVirtualization,
  measured,
  getMeasuredHeight,
}: ViewportRowsArgs<TRow>) {
  const layout = getRowLayout(rows, rowHeight, getMeasuredHeight);

  const { positions, fixedTemplate, findRowIdx } = layout;

  let rowOverscanStartIdx = 0;
  let rowOverscanEndIdx = rows.length - 1;

  if (enableVirtualization) {
    if (measured && clientHeight > 0) {
      const overscanThreshold = 4;
      const rowVisibleStartIdx = findRowIdx(scrollTop);
      const rowVisibleEndIdx = findRowIdx(scrollTop + clientHeight);
      rowOverscanStartIdx = Math.max(0, rowVisibleStartIdx - overscanThreshold);
      rowOverscanEndIdx = Math.min(rows.length - 1, rowVisibleEndIdx + overscanThreshold);
    } else {
      // Layout not measured yet: render a bounded slice, not every row.
      rowOverscanEndIdx = Math.min(rows.length - 1, unmeasuredRowCount - 1);
    }
  }

  // When measuring, rows outside the render window keep their measured height: leaving the window moves nothing.
  const isMeasuring = getMeasuredHeight !== undefined;
  const windowStart = isMeasuring ? rowOverscanStartIdx : 0;
  const windowEnd = isMeasuring ? rowOverscanEndIdx : rows.length - 1;
  const gridTemplateRows =
    positions === null
      ? (fixedTemplate ?? '')
      : buildTemplate(
          positions.map(({ height, estimate }, rowIdx) =>
            rowIdx >= windowStart && rowIdx <= windowEnd ? `minmax(${estimate}px,max-content)` : `${height}px`,
          ),
        );

  const { totalRowHeight, getRowTop, getRowHeight, getRowEstimate } = layout;
  return { rowOverscanStartIdx, rowOverscanEndIdx, totalRowHeight, gridTemplateRows, getRowTop, getRowHeight, getRowEstimate, findRowIdx };
}
