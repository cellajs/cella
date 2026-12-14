// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import type { Dispatch, SetStateAction } from 'react';
import type { ApiError } from '~/lib/api';
import type { ColumnOrColumnGroup as GridColumnOrColumnGroup } from '~/modules/common/data-grid';

/** Grid columns with a required `key`; the grid filters out hidden entries. */
export interface ColumnOrColumnGroup<TData> extends GridColumnOrColumnGroup<TData> {
  key: string;
  /** The CSV cell; without it the export writes the row field named by `key`. */
  exportValue?: (row: TData) => string | number | null | undefined;
}

/** A table's columns with their visibility toggles, as `useColumnVisibility` returns them. */
export interface ColumnState<TRow> {
  columns: ColumnOrColumnGroup<TRow>[];
  setColumns: Dispatch<SetStateAction<ColumnOrColumnGroup<TRow>[]>>;
  /** A person hid a column its definition shows. */
  hidesDefaultColumn: boolean;
}

export interface BaseTableBarProps<T, K> {
  selected: T[];
  queryKey: QueryKey;
  columnState: ColumnState<T>;
  clearSelection: () => void;
  searchVars: K;
  setSearch: (newValues: Partial<K>) => void;
}

export type CallbackArgs<T = void> =
  | (T extends void ? { status: 'success' } : { status: 'success'; data: T })
  | { status: 'fail'; error?: ApiError | Error }
  | { status: 'settle' };
