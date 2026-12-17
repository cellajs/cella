// review:unreviewed

import { getColumns, isNull, type SQL } from 'drizzle-orm';
import { type AnyPgTable, getTableConfig, type PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy } from 'shared';
import { getEntityTable } from '#/tables';

/** `publishedColumn` is the bound table's, present for a type whose rows can be drafts. */
interface ProductBindingTables {
  boundTable: AnyPgTable;
  hostTable: AnyPgTable;
  boundHostColumn: PgColumn;
  counterColumn: PgColumn;
  publishedColumn?: PgColumn;
}

/**
 * Each product binding with its tables, checked once at boot.
 * @throws Error naming the binding
 */
export const productBindingTables: ProductBindingTables[] = appConfig.productBindings.map(({ boundProductType, hostProductType, column }) => {
  if (!hierarchy.isProduct(boundProductType) || !hierarchy.isProduct(hostProductType)) {
    throw new Error(`[Permission] productBindings: "${boundProductType}" and "${hostProductType}" must both be product types.`);
  }
  const boundTable: AnyPgTable = getEntityTable(boundProductType);
  const boundHostColumn: PgColumn | undefined = getColumns(boundTable)[column];
  if (!boundHostColumn) throw new Error(`[Permission] productBindings: the ${boundProductType} table has no "${column}" column.`);
  if (getTableConfig(boundTable).foreignKeys.some((key) => key.onDelete === 'set null' && key.reference().columns.includes(boundHostColumn))) {
    throw new Error(
      `[Permission] productBindings: the foreign key on ${boundProductType}.${column} sets it to null, and a bound row is never unbound.`,
    );
  }
  const hostTable: AnyPgTable = getEntityTable(hostProductType);
  const counterColumn: PgColumn | undefined = getColumns(hostTable).boundCounter;
  if (!counterColumn?.notNull) {
    throw new Error(
      `[Permission] productBindings: the ${hostProductType} table has no non-null "boundCounter" column: add \`boundCounter: integer().notNull().default(0)\`.`,
    );
  }
  const publishedColumn: PgColumn | undefined = getColumns(boundTable).publishedAt;
  return { boundTable, hostTable, boundHostColumn, counterColumn, publishedColumn };
});

/** The bound host column of a bound table; undefined for a table no binding names. */
export const boundHostColumnOf = (table: AnyPgTable): PgColumn | undefined =>
  productBindingTables.find(({ boundTable }) => boundTable === table)?.boundHostColumn;

/** The rows bound to no host; undefined for a table no binding names, since none of its rows is bound. */
export const unboundWhere = (table: AnyPgTable): SQL | undefined => {
  const boundHostColumn = boundHostColumnOf(table);
  return boundHostColumn && isNull(boundHostColumn);
};
