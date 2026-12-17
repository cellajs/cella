// review:unreviewed

import { getColumns, getTableName } from 'drizzle-orm';
import { isChannel, isProduct } from 'shared';
import { objectEntries } from 'shared/utils/object-keys';
import { channelRecordedColumns, recordedColumnsByTable } from '#/db/recorded-columns';
import { secretColumnsOf } from '#/db/secret-columns';
import { unservedColumnsOf } from '#/db/utils/served-columns';
import { entityTables, resourceTables } from '#/tables';
import type { TableMeta } from './types';

/**
 * Varchar length from which the parser strips a column from row data, after change detection.
 * The publication carries every column: a column list is incompatible with REPLICA IDENTITY FULL.
 */
const stripColumnLength = 10_000;

/**
 * The recorded columns of a captured table.
 * @throws For an entry on a product table, a column the table lacks, or a secret column: CDC does not start.
 */
function recordedColumnsOf(type: string, tableName: string, columnKeys: string[]): readonly string[] {
  const columnsByAnyTable: Partial<Record<string, readonly string[]>> = recordedColumnsByTable;
  const declared = columnsByAnyTable[tableName] ?? [];
  if (declared.length > 0 && isProduct(type))
    throw new Error(`recordedColumnsByTable: ${tableName} is a product table, whose content no activity copies`);
  const columns = isChannel(type) ? [...channelRecordedColumns, ...declared] : declared;
  const secret = new Set(secretColumnsOf(tableName));
  for (const column of columns) {
    if (!columnKeys.includes(column)) throw new Error(`recordedColumnsByTable: ${tableName} has no column ${column}`);
    if (secret.has(column)) throw new Error(`recordedColumnsByTable: ${tableName}.${column} is a secret column`);
  }
  return columns;
}

function buildTableRegistry(): Map<string, TableMeta> {
  const captured = [
    ...objectEntries(entityTables).map(([type, table]) => ({ kind: 'entity' as const, type, table })),
    ...objectEntries(resourceTables).map(([type, table]) => ({ kind: 'resource' as const, type, table })),
  ];
  const registry = new Map<string, TableMeta>();

  for (const meta of captured) {
    const tableName = getTableName(meta.table);
    const columns = Object.entries(getColumns(meta.table));
    const columnNameMap = new Map(columns.map(([key, column]) => [column.name, key]));
    const longKeys = columns.filter(([, column]) => column.length !== undefined && column.length >= stripColumnLength);
    const strippedKeys = new Set([...longKeys.map(([key]) => key), ...unservedColumnsOf(meta.table)]);
    const recorded = recordedColumnsOf(meta.type, tableName, [...columnNameMap.values()]);
    registry.set(tableName, { ...meta, columnNameMap, strippedKeys, recordedColumns: recorded });
  }
  // An entry naming no captured table would record nothing: CDC does not start either.
  for (const tableName of Object.keys(recordedColumnsByTable)) {
    if (!registry.has(tableName)) throw new Error(`recordedColumnsByTable: ${tableName} is no captured table`);
  }

  return registry;
}

/** Captured tables by Drizzle table name. */
export const tableRegistry = buildTableRegistry();
