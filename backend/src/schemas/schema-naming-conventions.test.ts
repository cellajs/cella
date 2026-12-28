// review:unreviewed

import { getColumns, getTableName } from 'drizzle-orm';
import { entityIdColumnKey, entityIdColumnName, hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';
import { entityTables, resourceTables } from '#/tables';

// `shared` writes the hierarchy's SQL with `entityIdColumnName` and imports no table.
describe('entityIdColumnName', () => {
  it.each(Object.values({ ...entityTables, ...resourceTables }).map((table) => [getTableName(table), table] as const))(
    'is the name of every entity id column of %s',
    (_name, table) => {
      const columns: Record<string, { name: string } | undefined> = getColumns(table);
      for (const entityType of hierarchy.allTypes) {
        const column = columns[entityIdColumnKey(entityType)];
        if (column) expect(column.name).toBe(entityIdColumnName(entityType));
      }
    },
  );
});
