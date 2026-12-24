// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { ident, inPublic, literal } from '#/db/sql-objects';
import { publicationRowFilter } from '#/db/utils/publication-filter';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { entityTables, resourceTables } from '#/tables';
import { cdcPublicationName } from '../../../cdc/src/constants';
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

/** CDC creates its replication slot at startup: a logical slot cannot be created in a transaction that has written. */
async function run(): Promise<SideEffectBlock> {
  const tableSpecs = buildTableSpecs();
  const capturedTableNames = tableSpecs.map((s) => s.tableName);
  const filteredTables = tableSpecs.filter((s) => s.rowFilter);

  // The bulk write table keeps its key as replica identity: CDC reads only its inserts.
  const tableList = [
    ...tableSpecs.map((s) => (s.rowFilter ? `${inPublic(s.tableName)} WHERE (${s.rowFilter})` : inPublic(s.tableName))),
    inPublic(getTableName(syncBulkWritesTable)),
  ].join(', ');
  const publication = ident(cdcPublicationName);

  // The migrate step sets the other captured tables, after the side effects in this transaction. Postgres rejects every update
  // of a table whose row filter reads a column outside its replica identity: a new table's backfill before that step would fail.
  const migrationSql = `-- The publication CDC reads, only on a server with wal_level=logical (see compose.yaml).
-- A table with a row filter gets its full replica identity first; one that has it is not locked.
DO $$
DECLARE
  filtered text;
BEGIN
  FOR filtered IN
    SELECT relname FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relname = ANY (ARRAY[${filteredTables.map((s) => literal(s.tableName)).join(', ')}]::text[])
      AND relreplident <> 'f'
  LOOP
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', filtered);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = ${literal(cdcPublicationName)}) THEN
    ALTER PUBLICATION ${publication} SET TABLE ${tableList};
  ELSE
    CREATE PUBLICATION ${publication} FOR TABLE ${tableList};
  END IF;
END $$;
`;

  return {
    tag: 'cdc_setup',
    title: 'CDC publication',
    sql: migrationSql,
    notes: [
      `Captured tables (${capturedTableNames.length}): ${capturedTableNames.join(', ')}`,
      `Draft row filters (${filteredTables.length}): ${filteredTables.map((s) => s.tableName).join(', ') || 'none'}`,
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'CDC',
  produce: run,
};
