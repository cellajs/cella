// review:unreviewed

import { useState } from 'react';
import type { GridSelection } from '~/modules/common/data-grid/types';

/** A table's selection, passed whole to its grid and its bar. */
export interface RowSelection<TRow> extends GridSelection {
  /** In the order they were selected, a row the filter hides included */
  rows: TRow[];
  clear: () => void;
}

/**
 * Keeps a selection while the table is mounted: a filter that hides a selected row leaves it selected.
 * A row reads from the list while the list holds it and keeps its last copy while hidden. Rows are keyed by id, as `rowKeyById` keys them.
 */
export function useRowSelection<TRow extends { id: string }>(listRows: TRow[] | undefined): RowSelection<TRow> {
  const [kept, setKept] = useState<TRow[]>([]);
  const listRowsById = new Map(listRows?.map((row) => [row.id, row] as const));
  const rows = kept.map((row) => listRowsById.get(row.id) ?? row);

  const onChange = (rowKeys: Set<string>) => {
    const rowsById = new Map(rows.map((row) => [row.id, row] as const));
    setKept([...rowKeys].flatMap((id) => listRowsById.get(id) ?? rowsById.get(id) ?? []));
  };

  return { rows, rowKeys: new Set(kept.map((row) => row.id)), onChange, clear: () => setKept([]) };
}
