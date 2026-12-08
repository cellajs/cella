import { getTableName } from 'drizzle-orm';
import pc from 'picocolors';
import { publicationRowFilter } from '#/db/utils/publication-filter';
import { syncBulkMarkersTable } from '#/modules/entities/sync-state-db';
import { entityTables, resourceTables } from '#/tables';
import { cdcPublicationName, cdcSlotName } from '../../../cdc/src/constants';
import type { SideEffectBlock, SideEffectProducer } from '../types';

interface TableSpec {
  tableName: string;
  /** Publication row filter at the draft boundary. */
  rowFilter?: string;
}

/**
 * Publishes all columns: a column list conflicts with the REPLICA IDENTITY FULL that CDC needs (PG error 42P10).
 * A draft-lifecycle table's row filter (PG 17+) keeps draft edits out of the replication stream.
 */
function buildTableSpecs(): TableSpec[] {
  const entitySpecs = Object.entries(entityTables).map(([entityType, table]) => ({
    tableName: getTableName(table),
    rowFilter: publicationRowFilter(entityType, table),
  }));
  const resourceSpecs = Object.values(resourceTables).map((table) => ({ tableName: getTableName(table) }));
  return [...entitySpecs, ...resourceSpecs];
}

async function run(): Promise<SideEffectBlock> {
  const tableSpecs = buildTableSpecs();

  if (tableSpecs.length === 0) {
    console.error(pc.bold(pc.redBright('✘ No tracked tables found for CDC!')));
    console.error('  Please ensure that entityTables and resourceTables are defined correctly.');
    process.exit(1);
  }

  const trackedTableNames = tableSpecs.map((s) => s.tableName);
  const filteredTables = tableSpecs.filter((s) => s.rowFilter);

  // The bulk marker table keeps its key as replica identity: CDC reads only its inserts.
  const tableList = [
    ...tableSpecs.map((s) => (s.rowFilter ? `${s.tableName} WHERE (${s.rowFilter})` : s.tableName)),
    getTableName(syncBulkMarkersTable),
  ].join(', ');

  const migrationSql = `-- CDC (Change Data Capture) Setup
-- Sets up PostgreSQL logical replication for the activities CDC worker.
-- Requires: wal_level=logical (see compose.yaml)
-- Gracefully skips if logical replication is not available.

DO $$
BEGIN
  -- Check if pg_publication is available
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE relname = 'pg_publication') THEN
    RAISE NOTICE 'Logical replication not available - skipping CDC setup.';
    RETURN;
  END IF;

  -- 1. Create or update publication
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = '${cdcPublicationName}') THEN
      CREATE PUBLICATION ${cdcPublicationName} FOR TABLE ${tableList};
      RAISE NOTICE 'Created publication ${cdcPublicationName}';
    ELSE
      -- Publication exists: replace with current table list
      RAISE NOTICE 'Publication ${cdcPublicationName} already exists, syncing tables...';
      ALTER PUBLICATION ${cdcPublicationName} SET TABLE ${tableList};
      RAISE NOTICE 'Publication tables synced';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Publication setup failed: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
  END;

  -- 2. Set REPLICA IDENTITY FULL (separate block)
  BEGIN
${trackedTableNames.map((table) => `    ALTER TABLE ${table} REPLICA IDENTITY FULL;`).join('\n')}
    RAISE NOTICE 'REPLICA IDENTITY FULL set on all tracked tables';
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'REPLICA IDENTITY setup failed: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
  END;

  -- Replication slot ('${cdcSlotName}') is NOT created here: the migrator applies all
  -- migrations in one transaction, and logical slot creation always fails in a transaction
  -- that has performed writes. The CDC worker creates the slot at startup
  -- (cdc/src/pipeline/replication.ts).

  RAISE NOTICE 'CDC setup complete.';
END $$;
`;

  return {
    tag: 'cdc_setup',
    title: 'CDC, publication, replica identity, replication slot',
    sql: migrationSql,
    notes: [
      `Tracked tables (${trackedTableNames.length}): ${trackedTableNames.join(', ')}`,
      `Draft row filters (${filteredTables.length}): ${filteredTables.map((s) => s.tableName).join(', ') || 'none'}`,
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'CDC',
  produce: run,
};
