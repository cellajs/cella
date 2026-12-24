// review:unreviewed

import { getTableColumns, type SQLWrapper, sql } from 'drizzle-orm';
import {
  type AnyPgColumnBuilder,
  CheckBuilder,
  check,
  type PgBuildExtraConfigColumns,
  type PgTable,
  type PgTableExtraConfigValue,
  snakeCase,
} from 'drizzle-orm/pg-core';
import { literal } from '#/db/sql-objects';

type ExtraConfig = (PgTableExtraConfigValue | PgTableExtraConfigValue[])[];

/** The values a CHECK lists. */
const listed = (values: readonly string[]) => sql.raw(values.map(literal).join(', '));

/**
 * The CHECK of a list column over values TypeScript cannot type as a tuple (`accessScopes.all`): every element is a listed value.
 * A column declared with `enum` gets the same CHECK from `defineTable`.
 */
export const enumListCheck = (name: string, column: SQLWrapper, values: readonly string[]) =>
  check(name, sql`${column} <@ ARRAY[${listed(values)}]::varchar[]`);

/** A CHECK per enum column, skipping a name the table's own CHECKs take; a list of enum values holds only listed values. */
const enumChecks = (tableName: string, table: PgTable, extraConfig: ExtraConfig): CheckBuilder[] => {
  const ownNames = new Set(
    extraConfig
      .flat()
      .filter((value) => value instanceof CheckBuilder)
      .map((value) => value.name),
  );
  return Object.values(getTableColumns(table)).flatMap((column) => {
    const values = column.enumValues;
    if (!values?.length) return [];
    const name = `${tableName}_${column.name}_check`;
    if (ownNames.has(name)) return [];
    if (column.dimensions > 1) throw new Error(`Column ${tableName}.${column.name} is a nested enum array, which the table builder has no CHECK for`);
    if (Buffer.byteLength(name) > 63) throw new Error(`CHECK name ${name} is longer than the 63 bytes Postgres keeps`);
    return [column.dimensions === 1 ? enumListCheck(name, column, values) : check(name, sql`${column} IN (${listed(values)})`)];
  });
};

/** `snakeCase.table` that adds a CHECK listing the values of each enum column or enum list; a CHECK the table writes under that name replaces it. */
export const defineTable = <TTableName extends string, TColumnsMap extends Record<string, AnyPgColumnBuilder>>(
  name: TTableName,
  columns: TColumnsMap,
  extraConfig?: (self: PgBuildExtraConfigColumns<TColumnsMap>) => ExtraConfig,
) => {
  const built = snakeCase.table(name, columns, (self): ExtraConfig => {
    const own = extraConfig ? extraConfig(self) : [];
    return [...enumChecks(name, built, own), ...own];
  });
  return built;
};
