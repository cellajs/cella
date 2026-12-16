// review:unreviewed

import { getColumns, getTableName, type Table } from 'drizzle-orm';
import {
  type SecretColumnsOf,
  type ServerOnlyColumn,
  type SpreadSecretColumn,
  secretColumnsOf,
  serverOnlyColumns,
  spreadSecretColumns,
} from '#/db/secret-columns';

/** The secret columns of a table: its `secretColumnsByTable` entry and the `spreadSecretColumns` it has. */
export type SecretColumnsIn<T extends Table> = SecretColumnsOf<T['_']['name']> | Extract<keyof T['_']['columns'], SpreadSecretColumn>;

/** The columns of a table no response carries: its secret columns and the `serverOnlyColumns` it has. */
export type UnservedColumnsOf<T extends Table> = SecretColumnsIn<T> | Extract<keyof T['_']['columns'], ServerOnlyColumn>;

const secretColumnsIn = (table: Table): string[] => {
  const columns = getColumns(table);
  return [...secretColumnsOf(getTableName(table)), ...spreadSecretColumns.filter((key) => key in columns)];
};

/** The runtime twin of `UnservedColumnsOf`. */
export const unservedColumnsOf = (table: Table): string[] => {
  const columns = getColumns(table);
  return [...secretColumnsIn(table), ...serverOnlyColumns.filter((key) => key in columns)];
};

const omitColumns = (row: object, columns: string[]) => {
  const omitted = new Set(columns);
  return Object.fromEntries(Object.entries(row).filter(([key]) => !omitted.has(key)));
};

type ServedColumns<T extends Table> = Omit<T['_']['columns'], UnservedColumnsOf<T>>;

/** A table's columns less those no response carries, for a select or a returning whose rows reach a response. */
export const servedColumns = <T extends Table>(table: T): ServedColumns<T> => {
  const unserved = new Set(unservedColumnsOf(table));
  // Cast: `Object.fromEntries` loses the record's keys; the filter drops only the unserved ones.
  return Object.fromEntries(Object.entries(getColumns(table)).filter(([key]) => !unserved.has(key))) as ServedColumns<T>;
};

/** `servedColumns` applied to a row the server read or wrote whole, before a response returns it. */
export const servedRow = <T extends Table, R extends object>(table: T, row: R): Omit<R, UnservedColumnsOf<T>> =>
  // Cast: as in `servedColumns`.
  omitColumns(row, unservedColumnsOf(table)) as Omit<R, UnservedColumnsOf<T>>;

/** A row of `table` less its secret columns, for server code that has no use for them. */
export const withoutSecretColumns = <T extends Table, R extends object>(table: T, row: R): Omit<R, SecretColumnsIn<T>> =>
  // Cast: as in `servedColumns`.
  omitColumns(row, secretColumnsIn(table)) as Omit<R, SecretColumnsIn<T>>;
