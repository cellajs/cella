// review:unreviewed

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { adminOnlyWriteTables, immutabilitySql } from '#/db/immutability-triggers';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** Every table with an `organization_id` column in the `*-db.ts` files that `drizzle.config.ts` reads. An app table needs no entry. */
async function findTenantTables(): Promise<string[]> {
  const srcDir = join(import.meta.dirname, '..', '..', 'src');
  const files = ['modules', 'middlewares'].flatMap((dir) =>
    readdirSync(join(srcDir, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('-db.ts'))
      .map((file) => join(srcDir, dir, file)),
  );
  const modules: Record<string, unknown>[] = await Promise.all(files.map((file) => import(file)));
  const tables = modules.flatMap((mod) => Object.values(mod).filter((value) => is(value, PgTable)));
  const names = tables.filter((table) => Object.values(getColumns(table)).some(({ name }) => name === 'organization_id')).map(getTableName);
  return [...new Set(names)].sort();
}

async function run(): Promise<SideEffectBlock> {
  const { sql, tenantOnlyTables } = immutabilitySql(await findTenantTables());

  return {
    tag: 'immutability_setup',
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

export const sideEffect: SideEffectProducer = {
  name: 'Immutability',
  produce: run,
};
