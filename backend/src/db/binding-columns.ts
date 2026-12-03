import { getColumns } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy } from 'shared';
import { getEntityTable } from '#/tables';

/**
 * The binding column of each bound type's table and the version column of each host table, checked once at load: a
 * binding whose types are no products or whose tables lack the columns would refuse every read of the type, or never
 * tell the host's readers of a change.
 * @throws Error naming the binding
 */
const [bindingColumns, boundVersionColumns] = (appConfig.productBindings ?? []).reduce(
  ([bound, hosts], { boundProductType, hostProductType, column }) => {
    if (!hierarchy.isProduct(boundProductType) || !hierarchy.isProduct(hostProductType)) {
      throw new Error(`[Permission] productBindings: "${boundProductType}" and "${hostProductType}" must both be product types.`);
    }
    const table: AnyPgTable = getEntityTable(boundProductType);
    const bindingColumn: PgColumn | undefined = getColumns(table)[column];
    if (!bindingColumn) throw new Error(`[Permission] productBindings: the ${boundProductType} table has no "${column}" column.`);
    const hostTable: AnyPgTable = getEntityTable(hostProductType);
    const versionColumn: PgColumn | undefined = getColumns(hostTable).boundVersion;
    if (!versionColumn)
      throw new Error(
        `[Permission] productBindings: the ${hostProductType} table has no "boundVersion" column: add \`boundVersion: integer().notNull().default(0)\`.`,
      );
    return [bound.set(table, bindingColumn), hosts.set(hostTable, versionColumn)];
  },
  [new Map<AnyPgTable, PgColumn>(), new Map<AnyPgTable, PgColumn>()],
);

/** The column a table's rows name their host in, undefined for the table of a type no binding names. */
export const bindingColumnOf = (table: AnyPgTable): PgColumn | undefined => bindingColumns.get(table);

/** The version column of a host table, undefined for a table no binding hosts. */
export const boundVersionColumnOf = (table: AnyPgTable): PgColumn | undefined => boundVersionColumns.get(table);
