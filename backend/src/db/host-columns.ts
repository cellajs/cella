import { getColumns, isNull, type SQL } from 'drizzle-orm';
import { type AnyPgTable, getTableConfig, type PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy } from 'shared';
import { getEntityTable } from '#/tables';

/** One product binding's tables and columns; `publishedColumn` is the bound table's, for a type whose rows can be drafts. */
interface ProductBindingTables {
  boundTable: AnyPgTable;
  hostTable: AnyPgTable;
  hostColumn: PgColumn;
  versionColumn: PgColumn;
  publishedColumn?: PgColumn;
}

/**
 * Each product binding with its tables, checked once at load. A binding whose types are no products or whose tables lack
 * the columns would refuse every read of the type, or never tell the host's readers of a change, and a foreign key that
 * sets the column to null would unbind rows, which the touch refuses.
 * @throws Error naming the binding
 */
export const productBindingTables: ProductBindingTables[] = (appConfig.productBindings ?? []).map(({ boundProductType, hostProductType, column }) => {
  if (!hierarchy.isProduct(boundProductType) || !hierarchy.isProduct(hostProductType)) {
    throw new Error(`[Permission] productBindings: "${boundProductType}" and "${hostProductType}" must both be product types.`);
  }
  const boundTable: AnyPgTable = getEntityTable(boundProductType);
  const hostColumn: PgColumn | undefined = getColumns(boundTable)[column];
  if (!hostColumn) throw new Error(`[Permission] productBindings: the ${boundProductType} table has no "${column}" column.`);
  if (getTableConfig(boundTable).foreignKeys.some((key) => key.onDelete === 'set null' && key.reference().columns.includes(hostColumn))) {
    throw new Error(
      `[Permission] productBindings: the foreign key on ${boundProductType}.${column} sets it to null, and a bound row is never unbound.`,
    );
  }
  const hostTable: AnyPgTable = getEntityTable(hostProductType);
  const versionColumn: PgColumn | undefined = getColumns(hostTable).boundVersion;
  if (!versionColumn?.notNull) {
    throw new Error(
      `[Permission] productBindings: the ${hostProductType} table has no non-null "boundVersion" column: add \`boundVersion: integer().notNull().default(0)\`.`,
    );
  }
  const publishedColumn: PgColumn | undefined = getColumns(boundTable).publishedAt;
  return { boundTable, hostTable, hostColumn, versionColumn, publishedColumn };
});

/** The column a table's rows name their host in, undefined for the table of a type no binding names. */
export const hostColumnOf = (table: AnyPgTable): PgColumn | undefined =>
  productBindingTables.find(({ boundTable }) => boundTable === table)?.hostColumn;

/** The rows bound to no host. Undefined for the table of a type no binding names: none of its rows is bound. */
export const unboundWhere = (table: AnyPgTable): SQL | undefined => {
  const hostColumn = hostColumnOf(table);
  return hostColumn && isNull(hostColumn);
};
