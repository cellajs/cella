// review status:unreviewed

import { useState } from 'react';
import type { ColumnOrColumnGroup, ColumnState } from '~/modules/common/data-table/types';

/** Only the visibility toggles live in state: columns rebuilt every render follow a language switch. */
export function useColumnVisibility<TRow>(columns: ColumnOrColumnGroup<TRow>[]): ColumnState<TRow> {
  const [hiddenOverrides, setHiddenOverrides] = useState<Record<string, boolean>>({});
  const visibleColumns = columns.map((column) => ({ ...column, hidden: hiddenOverrides[column.key] ?? column.hidden }));
  const setColumns: ColumnState<TRow>['setColumns'] = (updater) => {
    const nextColumns = typeof updater === 'function' ? updater(visibleColumns) : updater;
    setHiddenOverrides((prev) => {
      const next = { ...prev };
      for (const column of nextColumns) {
        if (column.hidden !== undefined) next[column.key] = column.hidden;
      }
      return next;
    });
  };
  // What the view menu's dot marks: a column hidden by its definition or a width is no choice
  const hidesDefaultColumn = columns.some((column) => hiddenOverrides[column.key] === true && !column.hidden);
  return { columns: visibleColumns, setColumns, hidesDefaultColumn };
}
