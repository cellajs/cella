// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { productTables } from '#/db/product-tables.app';
import { inPublic, literal } from '#/db/sql-objects';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/**
 * Tells the planner that an organization's rows all have its tenant, which every product query filters on too.
 * It takes the two columns for independent otherwise, expects too few rows, and a list's first page reads them all.
 * ANALYZE runs once, as the statistics are created: autovacuum keeps them after.
 */
function run(): SideEffectBlock {
  const tables = Object.values(productTables).map((table) => getTableName(table()));
  const statistics = tables.map((table) => {
    const name = `${table}_tenant_organization_stats`;
    return `DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_statistic_ext WHERE stxnamespace = 'public'::regnamespace AND stxname = ${literal(name)}) THEN
    CREATE STATISTICS ${inPublic(name)} (dependencies) ON tenant_id, organization_id FROM ${inPublic(table)};
    ANALYZE ${inPublic(table)} (tenant_id, organization_id);
  END IF;
END $$;`;
  });

  return {
    tag: 'planner_statistics',
    title: 'Planner statistics, tenant and organization',
    sql: `-- An organization belongs to one tenant; a table's statistics hold it once ANALYZE ran.
${statistics.join('\n')}
`,
    notes: [`Tables with tenant and organization statistics: ${tables.join(', ')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Statistics',
  produce: run,
};
