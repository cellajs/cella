// review:unreviewed

import { type AnyColumn, asc, desc, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { OrderDirection } from '#/schemas/common-schemas';

interface GetOrderColumnsOpts<T extends Record<string, AnyColumn | SQLWrapper>> {
  field: keyof T;
  direction: OrderDirection;
  columns: T;
  tieBreaker: AnyColumn | SQLWrapper;
  append?: SQL[];
}

/** Resolves a list's field and direction, which its request schema defaults, to deterministic `.orderBy()` expressions. */
export const getOrderColumns = <T extends Record<string, AnyColumn | SQLWrapper>>({
  field,
  direction,
  columns,
  tieBreaker,
  append = [],
}: GetOrderColumnsOpts<T>): SQL[] => {
  const orderFunc = direction === 'asc' ? asc : desc;
  const selected = columns[field];
  const stableOrder = selected !== tieBreaker ? [orderFunc(tieBreaker)] : [];
  return [orderFunc(selected), ...stableOrder, ...append];
};

/** The `.orderBy()` expressions of a list whose request specifies no field: by creation, then by id. */
export const creationOrder = ({ createdAt, id }: { createdAt: AnyColumn; id: AnyColumn }, direction: OrderDirection): SQL[] =>
  getOrderColumns({ field: 'createdAt', direction, columns: { createdAt }, tieBreaker: id });
