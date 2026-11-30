import type { RowData, TableMeta } from '../types';

/**
 * The old and the new value of each audited column a change moved, compared as JSON like `getChangedFields`. Expects
 * camelCase keys, so run convertRowKeys first.
 * @param before - The row as it was; null for a create.
 * @param after - The row as it is; null for a delete.
 * @returns null when the change moved no audited column.
 */
export function changesOf(tableMeta: TableMeta, before: RowData | null, after: RowData | null): Record<string, [unknown, unknown]> | null {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const column of tableMeta.auditedColumns) {
    const pair: [unknown, unknown] = [before?.[column] ?? null, after?.[column] ?? null];
    if (JSON.stringify(pair[0]) !== JSON.stringify(pair[1])) changes[column] = pair;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}
