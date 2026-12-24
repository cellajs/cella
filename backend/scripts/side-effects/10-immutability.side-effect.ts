// review:unreviewed

import { globSync } from 'node:fs';
import { join } from 'node:path';
import { getColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { adminOnlyWriteTables, immutabilitySql } from '#/db/immutability-triggers';
import { tableFileGlobs } from '../../drizzle.config';
import type { SideEffectBlock } from './combine-side-effects';

/** Every table with an `organization_id` column in the files Drizzle Kit reads. An app table needs no entry. */
async function findTenantTables(): Promise<string[]> {
  const backendDir = join(import.meta.dirname, '..', '..');
  const files = globSync(tableFileGlobs, { cwd: backendDir }).map((file) => join(backendDir, file));
  const modules: Record<string, unknown>[] = await Promise.all(files.map((file) => import(file)));
  const tables = modules.flatMap((mod) => Object.values(mod).filter((value) => is(value, PgTable)));
  const names = tables.filter((table) => Object.values(getColumns(table)).some(({ name }) => name === 'organization_id')).map(getTableName);
  return [...new Set(names)].sort();
}

/** Identity columns stay fixed after a row's insert, and only the owner writes the admin-only tables. */
export async function sideEffect(): Promise<SideEffectBlock> {
  const { sql, tenantOnlyTables } = immutabilitySql(await findTenantTables());

  return {
    title: 'Immutability triggers, identity columns, write guards',
    sql: `-- Identity columns stay fixed after a row's insert, and only the owner writes the admin-only tables.
${sql}
`,
    notes: [
      `Organization id fixed, no other rule: ${tenantOnlyTables.join(', ') || 'none'}`,
      `Admin-only writes: ${adminOnlyWriteTables.join(', ')}`,
    ],
  };
}
