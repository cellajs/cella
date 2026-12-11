// review status:unreviewed

import type { SortColumn } from '~/modules/common/data-grid';

// Method syntax keeps the parameter bivariant: a route narrows `orderBy`, and its schema reads others as the default.
type SetOrderBy = { setSearch(values: { orderBy?: string }): void }['setSearch'];

/** Converts a list's `orderBy` (`'name desc'`; no direction means ascending) to grid sort columns and back. */
export const useSortColumns = (orderBy: string | undefined, setSearch: SetOrderBy) => {
  const [columnKey, order = 'asc'] = orderBy?.split(' ') ?? [];
  const sortColumns: SortColumn[] = columnKey ? [{ columnKey, direction: order === 'asc' ? 'ASC' : 'DESC' }] : [];

  const setSortColumns = ([first]: SortColumn[]) =>
    setSearch({ orderBy: first && `${first.columnKey} ${first.direction === 'ASC' ? 'asc' : 'desc'}` });

  return { sortColumns, setSortColumns };
};
