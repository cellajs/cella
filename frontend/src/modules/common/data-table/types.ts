// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import type { Dispatch, SetStateAction } from 'react';
import type { Column } from '~/modules/common/data-grid/types';
import type { TableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import type { RowSelection } from '~/modules/common/data-table/use-row-selection';

/** Grid columns with a required `key`; the grid filters out hidden entries. */
export interface TableColumn<TData> extends Column<TData> {
  key: string;
  /** The CSV cell; without it the export writes the row field named by `key`. */
  exportValue?: (row: TData) => string | number | null | undefined;
}

/** A table's columns with their visibility toggles, as `useColumnVisibility` returns them. */
export interface ColumnState<TRow> {
  columns: TableColumn<TRow>[];
  setColumns: Dispatch<SetStateAction<TableColumn<TRow>[]>>;
  /** A person hid a column its definition shows. */
  hidesDefaultColumn: boolean;
}

export interface BaseTableBarProps<T, K> {
  selection: RowSelection<T>;
  queryKey: QueryKey;
  columnState: ColumnState<T>;
  filters: TableBarFilters;
  searchVars: K;
  setSearch: (newValues: Partial<K>) => void;
}
