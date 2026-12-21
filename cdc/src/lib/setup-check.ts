// review:unreviewed

import { getTableName, sql } from 'drizzle-orm';
import { publicationRowFilter } from '#/db/utils/publication-filter';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { cdcPublicationName } from '../constants';
import { tableRegistry } from '../table-registry';
import { cdcDb, type Executor } from './db';
import { log } from './pino';

/** Expected `pg_publication_tables.rowfilter` for a captured table, or null. */
function expectedRowFilter(table: string): string | null {
  const meta = tableRegistry.get(table);
  const filter = meta?.kind === 'entity' ? publicationRowFilter(meta.type, meta.table) : undefined;
  // Postgres wraps stored publication filters in parentheses.
  return filter ? `(${filter})` : null;
}

/**
 * Checks whether `wal_level` supports logical replication (Postgres 19+ also accepts `replica`).
 * @returns Problem description, or null when valid.
 */
export async function walLevelProblem(db: Executor = cdcDb): Promise<string | null> {
  const [settings] = (
    await db.execute<{ wal_level: string; effective_wal_level: string | null }>(
      sql`SELECT current_setting('wal_level') AS wal_level, current_setting('effective_wal_level', true) AS effective_wal_level`,
    )
  ).rows;
  const accepted = settings.effective_wal_level === null ? ['logical'] : ['replica', 'logical'];
  if (accepted.includes(settings.wal_level)) return null;
  return `wal_level is '${settings.wal_level}': logical replication needs ${accepted.map((level) => `'${level}'`).join(' or ')}`;
}

/**
 * Validates publication tables, row filters, REPLICA IDENTITY FULL, and database login privileges before subscribing.
 * @returns List of problem descriptions; empty when setup is valid.
 */
export async function checkReplicationSetup(db: Executor = cdcDb): Promise<string[]> {
  const problems: string[] = [];
  const captured = [...tableRegistry.keys()].sort();

  const walProblem = await walLevelProblem(db);
  if (walProblem) problems.push(walProblem);

  const publishedFilters = new Map(
    (
      await db.execute<{ tablename: string; rowfilter: string | null }>(
        sql`SELECT tablename, rowfilter FROM pg_publication_tables WHERE pubname = ${cdcPublicationName} AND schemaname = 'public'`,
      )
    ).rows.map((row) => [row.tablename, row.rowfilter]),
  );
  const published = [...publishedFilters.keys()];
  const expected = [...captured, getTableName(syncBulkWritesTable)];
  const missing = expected.filter((table) => !publishedFilters.has(table));
  const extra = published.filter((table) => !expected.includes(table));
  const misfiltered = captured.filter((table) => publishedFilters.has(table) && publishedFilters.get(table) !== expectedRowFilter(table));
  if (missing.length) problems.push(`publication '${cdcPublicationName}' lacks captured tables: ${missing.join(', ')}. Run the CDC migration`);
  if (extra.length) problems.push(`publication '${cdcPublicationName}' holds tables CDC does not capture: ${extra.sort().join(', ')}`);
  if (misfiltered.length) {
    const found = misfiltered.map((table) => `${table} (${publishedFilters.get(table) ?? 'none'}, expected ${expectedRowFilter(table) ?? 'none'})`);
    problems.push(`publication '${cdcPublicationName}' has another row filter on: ${found.join(', ')}. Run the CDC migration`);
  }

  const identities = await db.execute<{ relname: string }>(
    sql`SELECT c.relname FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relreplident <> 'f'
          AND c.relname IN (${sql.join(
            captured.map((table) => sql`${table}`),
            sql`, `,
          )})
        ORDER BY c.relname`,
  );
  if (identities.rows.length) {
    problems.push(`captured tables without REPLICA IDENTITY FULL: ${identities.rows.map((row) => row.relname).join(', ')}. Run the CDC migration`);
  }

  // Managed Postgres rejects BYPASSRLS; table ownership bypasses non-forced RLS, without which `seq` updates match zero rows.
  const role = (
    await db.execute<{ role: string; superuser: boolean; bypass_rls: boolean; replication: boolean; rls_blocked_tables: string[] }>(
      sql`SELECT r.rolname AS role, r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls, r.rolreplication AS replication,
            COALESCE(
              (SELECT array_agg(c.relname::text ORDER BY c.relname) FROM pg_class c
               WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
                 AND (c.relforcerowsecurity OR c.relowner <> r.oid)),
              '{}'::text[]
            ) AS rls_blocked_tables
          FROM pg_roles r WHERE r.rolname = current_user`,
    )
  ).rows[0];
  if (role && !role.superuser) {
    if (!role.replication) problems.push(`role ${role.role} lacks REPLICATION`);
    if (!role.bypass_rls && role.rls_blocked_tables.length) {
      problems.push(`role ${role.role} does not bypass row-level security on: ${role.rls_blocked_tables.join(', ')}`);
    }
  }

  // Warn when WAL retention is uncapped; a stopped CDC process could fill disk.
  const keepSize = (await db.execute<{ max_slot_wal_keep_size: string }>(sql`SHOW max_slot_wal_keep_size`)).rows[0]?.max_slot_wal_keep_size;
  if (keepSize === '-1') log.warn('max_slot_wal_keep_size is unlimited: a CDC process that is down keeps WAL until the disk is full. Set a limit');

  return problems;
}
