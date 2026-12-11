// review status:unreviewed

import { getColumns, getTableName } from 'drizzle-orm';
import { appConfig, toColumnName, toTableName } from 'shared';
import { describe, expect, it } from 'vitest';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { entityTables } from '#/tables';

// The Yjs relay derives table and column names without importing backend tables.
describe('yjs schema-naming conventions match the drizzle schema', () => {
  // Column keys the relay's permission SQL reads.
  const readKeys = ['id', 'createdBy', 'tenantId', ...Object.values(appConfig.entityIdColumnKeys)];

  it('memberships table and the columns the engine reads', () => {
    const cols = getColumns(membershipsTable) as Record<string, { name: string }>;
    expect(toTableName('membership')).toBe(getTableName(membershipsTable));
    for (const key of ['channelType', 'channelId', 'role', 'userId']) {
      expect(cols[key]?.name, `memberships.${key}`).toBe(toColumnName(key));
    }
  });

  it('snake_cases camelCase entity types from app configs', () => {
    // App configs add camelCase entity types; without snake_casing the Yjs relay derives a wrong table name.
    expect(toTableName('courseSection')).toBe('course_sections');
    expect(toTableName('task')).toBe('tasks');
  });

  it('each entity table name and read-columns follow the convention', () => {
    for (const [entityType, table] of Object.entries(entityTables)) {
      expect(toTableName(entityType), `table name for "${entityType}"`).toBe(getTableName(table));

      const cols = getColumns(table) as Record<string, { name: string }>;
      for (const key of readKeys) {
        // A missing column is fine: the relay checks at runtime which columns a table has.
        if (cols[key]) expect(cols[key].name, `column "${entityType}.${key}"`).toBe(toColumnName(key));
      }
    }
  });
});
