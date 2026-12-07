import { getColumns, getTableName, type Table } from 'drizzle-orm';
import {
  type SecretColumnsOf,
  type ServerOnlyColumn,
  type SpreadSecretColumn,
  secretColumnsOf,
  serverOnlyColumns,
  spreadSecretColumns,
} from '#/db/secret-columns';

/** The columns of a table no response carries: its `secretColumns` and the `spreadSecretColumns` and `serverOnlyColumns` it has. */
export type UnservedColumnsOf<T extends Table> =
  | SecretColumnsOf<T['_']['name']>
  | Extract<keyof T['_']['columns'], SpreadSecretColumn | ServerOnlyColumn>;

/** The runtime twin of `UnservedColumnsOf`. */
export const unservedColumnsOf = (table: Table): string[] => {
  const columns = getColumns(table);
  return [...secretColumnsOf(getTableName(table)), ...[...spreadSecretColumns, ...serverOnlyColumns].filter((key) => key in columns)];
};

type ServedColumns<T extends Table> = Omit<T['_']['columns'], UnservedColumnsOf<T>>;

/**
 * A table's columns less those no response carries, for a select or a returning whose rows reach a response. It is the
 * runtime twin of `createSelectSchema`: a column the response schema leaves out is never selected for it.
 */
export const servedColumns = <T extends Table>(table: T): ServedColumns<T> => {
  const unserved = new Set(unservedColumnsOf(table));
  // Cast: `Object.fromEntries` loses the column record's keys, which the filter keeps but for the unserved ones.
  return Object.fromEntries(Object.entries(getColumns(table)).filter(([key]) => !unserved.has(key))) as ServedColumns<T>;
};

/** `servedColumns` for a row the server read or wrote whole for its own use: the row less those columns, before it answers. */
export const servedRow = <T extends Table, R extends object>(table: T, row: R): Omit<R, UnservedColumnsOf<T>> => {
  const unserved = new Set(unservedColumnsOf(table));
  // Cast: as in `servedColumns`.
  return Object.fromEntries(Object.entries(row).filter(([key]) => !unserved.has(key))) as Omit<R, UnservedColumnsOf<T>>;
};
