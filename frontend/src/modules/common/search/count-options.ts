// review:unreviewed

/** Per option value, the rows that fail no other filter; a value that only failing rows hold counts 0. */
export function countOptions<TRow, TValue extends string>(
  rows: TRow[],
  valuesOf: (row: TRow) => TValue[],
  failsOtherFilter: (row: TRow) => boolean,
): Map<TValue, number> {
  const counts = new Map<TValue, number>();
  for (const row of rows) {
    const counted = failsOtherFilter(row) ? 0 : 1;
    for (const value of valuesOf(row)) counts.set(value, (counts.get(value) ?? 0) + counted);
  }
  return counts;
}
