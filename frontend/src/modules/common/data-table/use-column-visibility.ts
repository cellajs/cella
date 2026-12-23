// review:unreviewed

import { useState } from 'react';
import type { ColumnState, TableColumn } from '~/modules/common/data-table/types';

/** Only the visibility toggles live in state: columns rebuilt every render follow a language switch. */
export function useColumnVisibility<TRow>(columns: TableColumn<TRow>[]): ColumnState<TRow> {
  const [hiddenOverrides, setHiddenOverrides] = useState<Record<string, boolean>>({});
  // A column a person turned on shows at every width; until then its breakpoints decide
  const visibleColumns = columns.map((column) => {
    const hidden = hiddenOverrides[column.key];
    if (hidden === undefined) return column;
    return hidden ? { ...column, hidden } : { ...column, hidden, minBreakpoint: undefined, maxBreakpoint: undefined };
  });
  const setColumns: ColumnState<TRow>['setColumns'] = (updater) => {
    const nextColumns = typeof updater === 'function' ? updater(visibleColumns) : updater;
    setHiddenOverrides((prev) => {
      const next = { ...prev };
      // Records a choice only for a column the caller changed, never for one it passed through
      for (const column of nextColumns) {
        if (column.hidden !== undefined && !visibleColumns.includes(column)) next[column.key] = column.hidden;
      }
      return next;
    });
  };
  // What the view menu's dot marks: a column hidden by its definition or a width is no choice
  const hidesDefaultColumn = columns.some((column) => hiddenOverrides[column.key] === true && !column.hidden);
  return { columns: visibleColumns, setColumns, hidesDefaultColumn };
}
