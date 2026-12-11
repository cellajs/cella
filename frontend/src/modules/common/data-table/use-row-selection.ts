// review status:unreviewed

import { useState } from 'react';

/** Keeps the selected row objects: bars read their fields even after the list refetches. */
export function useRowSelection<TRow extends { id: string }>(rows: TRow[] | undefined) {
  const [selected, setSelected] = useState<TRow[]>([]);

  const onSelectedRowsChange = (rowIds: Set<string>) => {
    if (rows) setSelected(rows.filter((row) => rowIds.has(row.id)));
  };

  const selectedRowIds = new Set(selected.map((row) => row.id));

  return { selected, selectedRowIds, onSelectedRowsChange, clearSelection: () => setSelected([]) };
}
