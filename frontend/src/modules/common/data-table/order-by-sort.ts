// review:unreviewed

import type { SortColumn } from '~/modules/common/data-grid/types';

// Method syntax keeps the parameter bivariant: a route narrows `orderBy`, and its schema reads others as the default.
// biome-ignore lint/style/useConsistentMethodSignatures: the bivariant parameter is the purpose
type SetOrderBy = { setSearch(values: { orderBy?: string }): void }['setSearch'];

/** Converts a list's `orderBy` (`'name desc'`; no direction means ascending) to grid sort columns and back. */
export const orderBySort = (orderBy: string | undefined, setSearch: SetOrderBy) => {
  const [columnKey, order = 'asc'] = orderBy?.split(' ') ?? [];
  const sortColumns: SortColumn[] = columnKey ? [{ columnKey, direction: order === 'asc' ? 'ASC' : 'DESC' }] : [];

  // A Ctrl or Cmd click appends its column: a list orders by one column, the last clicked.
  const setSortColumns = (columns: SortColumn[]) => {
    const last = columns.at(-1);
    setSearch({ orderBy: last && `${last.columnKey} ${last.direction === 'ASC' ? 'asc' : 'desc'}` });
  };

  return { sortColumns, setSortColumns };
};
