// review:unreviewed

import { useState } from 'react';

/**
 * Keeps the selected row objects: bars read their fields even after the list refetches.
 * A selection ends with the filter it was made under: `filterKey` is the list's `tableBarFilters` key.
 */
export function useRowSelection<TRow extends { id: string }>(rows: TRow[] | undefined, filterKey: string) {
  const [kept, setKept] = useState<{ selected: TRow[]; filterKey: string }>({ selected: [], filterKey });
  if (kept.filterKey !== filterKey) setKept({ selected: [], filterKey });
  const { selected } = kept;

  const onSelectedRowsChange = (rowIds: Set<string>) => {
    if (rows) setKept({ selected: rows.filter((row) => rowIds.has(row.id)), filterKey });
  };

  const selectedRowIds = new Set(selected.map((row) => row.id));

  return { selected, selectedRowIds, onSelectedRowsChange, clearSelection: () => setKept({ selected: [], filterKey }) };
}
