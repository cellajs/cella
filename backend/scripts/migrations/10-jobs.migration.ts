import { jobsSchema } from '#/lib/pg-boss';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** `queue` columns that name a queue's table or fix its shape. */
const ownerOnlyQueueColumns = ['name', 'policy', 'partition', 'table_name'];

/** pg-boss functions the runtime calls: the clock, and `create_queue`, which the scheduler runs at every start. */
const runtimeFunctions = ['job_now', 'create_queue'];

/**
 * Privileges the runtime role needs on the job store, then a check that it holds nothing more. The runtime only reads
 * `bam`, updates no column of {@link ownerOnlyQueueColumns}, truncates nothing and executes only
 * {@link runtimeFunctions}. The installer (`install-jobs-schema.ts`) runs every `bam` command as the owner, an upgrade
 * formats `queue.table_name` into owner DDL, and `job_table_run` executes its argument. The queue insert `create_queue` needs
 * stays, and the installer refuses a `table_name` pg-boss would not derive. Default privileges cover the tables pg-boss
 * creates later. Skips when the schema does not exist yet: the installer applies the same grants right after it.
 * @param schema - The pg-boss schema name.
 * @throws When `runtime_role` still holds a privilege the check lists, through PUBLIC or a role it is a member of.
 */
export function jobsGrantsSql(schema: string): string {
  const ownerOnly = `'{${ownerOnlyQueueColumns.join(',')}}'::text[]`;
  const callable = `'{${runtimeFunctions.join(',')}}'::text[]`;
  return `DO $$
DECLARE
  queue_columns text;
  widened text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = '${schema}') THEN
    RAISE NOTICE 'Skipping job store grants - schema ${schema} not installed yet.';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'runtime_role') THEN
    RAISE NOTICE 'Skipping job store grants - roles not available.';
    RETURN;
  END IF;

  GRANT USAGE ON SCHEMA ${schema} TO runtime_role;
  REVOKE ALL ON ALL TABLES IN SCHEMA ${schema} FROM runtime_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO runtime_role;
  REVOKE INSERT, UPDATE, DELETE ON ${schema}.bam, ${schema}.version FROM runtime_role;
  REVOKE UPDATE, DELETE ON ${schema}.queue FROM runtime_role;
  GRANT UPDATE ON ${schema}.version TO runtime_role;
  -- Read at grant time, so the columns a pg-boss upgrade adds follow.
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO queue_columns FROM pg_attribute
  WHERE attrelid = '${schema}.queue'::regclass AND attnum > 0 AND NOT attisdropped AND attname <> ALL (${ownerOnly});
  EXECUTE format('GRANT UPDATE (%s) ON ${schema}.queue TO runtime_role', queue_columns);
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO runtime_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} REVOKE TRUNCATE ON TABLES FROM runtime_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO runtime_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT USAGE, SELECT ON SEQUENCES TO runtime_role;
  REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ${schema} FROM PUBLIC, runtime_role;
  GRANT EXECUTE ON FUNCTION ${schema}.job_now(), ${schema}.create_queue(text, jsonb) TO runtime_role;

  widened := ARRAY(
      SELECT c.oid::regclass::text || ':TRUNCATE' FROM pg_class c
      WHERE c.relnamespace = '${schema}'::regnamespace AND c.relkind IN ('r', 'p') AND has_table_privilege('runtime_role', c.oid, 'TRUNCATE'))
    || ARRAY(
      SELECT e.tbl || ':' || e.priv FROM (VALUES ('bam', 'INSERT'), ('bam', 'UPDATE'), ('bam', 'DELETE'), ('queue', 'DELETE')) AS e(tbl, priv)
      WHERE has_table_privilege('runtime_role', '${schema}.' || e.tbl, e.priv))
    || ARRAY(
      SELECT 'queue.' || col || ':UPDATE' FROM unnest(${ownerOnly}) AS col
      WHERE has_column_privilege('runtime_role', '${schema}.queue', col, 'UPDATE'))
    || ARRAY(
      SELECT p.oid::regprocedure::text || ':EXECUTE' FROM pg_proc p
      WHERE p.pronamespace = '${schema}'::regnamespace AND p.proname <> ALL (${callable}) AND has_function_privilege('runtime_role', p.oid, 'EXECUTE'));
  IF cardinality(widened) > 0 THEN
    RAISE EXCEPTION 'Job store grants: runtime_role holds more than the runtime needs: %', array_to_string(widened, ', ');
  END IF;

  RAISE NOTICE 'Job store grants complete.';
END $$;
`;
}

async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Job store (pg-boss) privileges for runtime_role
-- The schema itself is installed by the migrate companion on the admin DSN; see
-- backend/scripts/db/install-jobs-schema.ts, which applies these same grants right after installing.
${jobsGrantsSql(jobsSchema)}`;

  return {
    tag: 'jobs_grants',
    title: 'Job store privileges',
    sql: migrationSql,
    notes: [`Job store schema: ${jobsSchema} (runtime_role: table privileges, default privileges for later tables)`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Jobs',
  produce: run,
};
