// review:unreviewed

import { getTableColumns, sql } from 'drizzle-orm';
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

/** A CHECK per enum column, skipping a name the table's own CHECKs take. */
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
    if (column.dimensions > 0) throw new Error(`Column ${tableName}.${column.name} is an enum array, which the table builder has no CHECK for`);
    if (Buffer.byteLength(name) > 63) throw new Error(`CHECK name ${name} is longer than the 63 bytes Postgres keeps`);
    return [check(name, sql`${column} IN (${sql.raw(values.map(literal).join(', '))})`)];
  });
};

/** `snakeCase.table` that adds a CHECK listing the values of each enum column; a CHECK the table writes under that name replaces it. */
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
