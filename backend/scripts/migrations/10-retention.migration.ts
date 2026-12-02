import { appConfig } from 'shared';
import {
  agedSql,
  expiryRules,
  expiryTableOf,
  type HostReference,
  intervalOf,
  partitionConfigs,
  sweepRules,
  tombstonePeriod,
  tombstoneTables,
  type UnreferencedRule,
  unreferencedPeriod,
  unreferencedRules,
} from '#/db/retention-rules';
import { appRetentionSteps } from '#/db/retention-steps.app';
import { storageColumnsOf } from '#/db/storage-columns';
import type { ExpiryRule, PartitionConfig } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

const { retention } = appConfig;

/** Tombstones one batch removes; a commit between batches keeps each transaction small for the CDC worker. */
const tombstoneBatchSize = 1000;

/** How long a partitioned table keeps its rows, as the migration's header and notes state it. */
const keptFor = ({ period }: PartitionConfig) => (period ? `${retention[period]} days` : 'indefinite');

/** The condition under which no live row of one host names the embedded row `e`, in its organization. */
const notNamedBy = ({ table, column, isArray }: HostReference): string =>
  isArray
    ? `AND NOT EXISTS (SELECT 1 FROM ${table} h, unnest(h.${column}) AS named(id)
          WHERE h.deleted_at IS NULL AND h.organization_id = e.organization_id AND named.id = e.id)`
    : `AND NOT EXISTS (SELECT 1 FROM ${table} h
          WHERE h.deleted_at IS NULL AND h.organization_id = e.organization_id AND h.${column} = e.id)`;

/**
 * The soft delete of one batch of rows of an owned embedding that no live host names. A row inside the
 * unreferenced-items period stays: its host may not be written yet, as with a file uploaded into a form. The
 * tombstone takes ids of its own in `stx`: with the last writer's, that writer's tab takes the delete for an echo.
 */
export const unreferencedBatchSql = ({ table, hosts }: UnreferencedRule): string => `UPDATE ${table} t
    SET deleted_at = now(), deleted_by = NULL, updated_at = now(), updated_by = NULL,
        stx = t.stx || jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'retention')
    WHERE t.deleted_at IS NULL AND t.id IN (
      SELECT e.id FROM ${table} e
      WHERE e.deleted_at IS NULL AND e.created_at < now() - ${intervalOf(unreferencedPeriod.period)}
        ${hosts.map(notNamedBy).join('\n        ')}
      LIMIT ${tombstoneBatchSize}
    )`;

/** One owned embedding's loop inside the procedure, a commit between batches as for the tombstones. */
const generateUnreferencedSql = (rule: UnreferencedRule): string => `LOOP
    ${unreferencedBatchSql(rule)};
    GET DIAGNOSTICS removed = ROW_COUNT;
    EXIT WHEN removed = 0;
    IF commit_batches THEN COMMIT; END IF;
  END LOOP;`;

/** The procedure's block for the owned embeddings; empty without one, which leaves the procedure of such an app as it was. */
const unreferencedBlock =
  unreferencedRules.length === 0
    ? ''
    : `-- Owned embedded rows: one no live host names is soft-deleted past the unreferenced-items period, a batch at a time.
  ${unreferencedRules.map(generateUnreferencedSql).join('\n  ')}

  `;

/**
 * The soft delete of one batch of the rows an expiry rule ages out, as `unreferencedBatchSql` writes it, and the
 * queueing of their stored files for the cleanup: a soft delete fires no delete trigger.
 */
export const expiryBatchSql = (rule: ExpiryRule): string => {
  const table = expiryTableOf(rule);
  const storage = storageColumnsOf(table);
  const update = `UPDATE ${table} t
      SET deleted_at = now(), deleted_by = NULL, updated_at = now(), updated_by = NULL,
          stx = t.stx || jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'retention')
      FROM (
        SELECT d.ctid FROM ${table} d
        WHERE d.deleted_at IS NULL AND (${rule.aged({ after: intervalOf(rule.period) })})
        LIMIT ${tombstoneBatchSize}
      ) due
      WHERE t.ctid = due.ctid`;
  if (storage.length === 0) return update;
  return `WITH expired AS (
      ${update}
      RETURNING t.id, t.tenant_id, t.organization_id, ${storage.map((column) => `t.${column}`).join(', ')}
    )
    INSERT INTO public.deleted_storage (entity_type, entity_id, tenant_id, organization_id, storage)
    SELECT '${rule.entityType}', id, tenant_id, organization_id, jsonb_build_object(${storage.map((column) => `'${column}', ${column}`).join(', ')})
    FROM expired`;
};

/** The procedure's block for the expiry rules; empty without one. */
const expiryBlock =
  expiryRules.length === 0
    ? ''
    : `-- Rows that end on a date of their own become tombstones, their stored files queued for the cleanup, a batch at a time.
  ${expiryRules
    .map(
      (rule) => `LOOP
    ${expiryBatchSql(rule)};
    GET DIAGNOSTICS removed = ROW_COUNT;
    EXIT WHEN removed = 0;
    IF commit_batches THEN COMMIT; END IF;
  END LOOP;`,
    )
    .join('\n  ')}

  `;

/** The procedure's opening block for the app's steps; empty without one, which leaves the procedure as it was. */
const appStepsBlock =
  appRetentionSteps.length === 0
    ? ''
    : `-- The app's steps, before anything ages out (appRetentionSteps in retention-steps.app.ts).
  ${appRetentionSteps.map(({ sql }) => `${sql};`).join('\n  ')}

  `;

/** The procedure the jobs worker's nightly `retention` job calls (`runRetention`). */
export const retentionProcedure = 'apply_retention';

/**
 * Generates an idempotent, catalog-driven conversion of a table to native range partitions.
 * Constraints, indexes, and triggers are captured and replayed after the source table is
 * dropped because their schema-wide names would otherwise collide. A DEFAULT partition catches
 * rows outside every range; `apply_retention()` moves them into place.
 */
function generateTablePartitionSql(config: PartitionConfig): string {
  return `  -- ==========================================================================
  -- ${config.name.toUpperCase()}: convert to partitioned by RANGE (${config.partitionColumn})
  -- ==========================================================================

  IF NOT EXISTS (
    SELECT 1 FROM pg_partitioned_table pt
    JOIN pg_class c ON c.oid = pt.partrelid
    WHERE c.relname = '${config.name}' AND c.relnamespace = 'public'::regnamespace
  ) THEN
    -- 1a. Guard: PK must include the partition column
    SELECT array_agg(a.attname::text ORDER BY x.ord) INTO pk_cols
      FROM pg_constraint con
      JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS x(attnum, ord) ON true
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = x.attnum
      WHERE con.conrelid = 'public.${config.name}'::regclass AND con.contype = 'p';
    IF pk_cols IS NULL OR NOT ('${config.partitionColumn}' = ANY(pk_cols)) THEN
      RAISE EXCEPTION '${config.name}: primary key (%) must include partition column ${config.partitionColumn}', pk_cols;
    END IF;

    -- 1b. Guard: no non-PK unique constraints (cannot exist on the partitioned table)
    IF EXISTS (
      SELECT 1 FROM pg_constraint con
      WHERE con.conrelid = 'public.${config.name}'::regclass AND con.contype = 'u'
    ) THEN
      RAISE EXCEPTION '${config.name}: unique constraints other than the PK cannot be carried onto a table partitioned by ${config.partitionColumn}';
    END IF;

    -- 2. Capture PK, FKs, non-constraint indexes, and triggers for replay after the
    --    swap (earlier blocks may already have attached triggers, e.g. immutability)
    SELECT pg_get_constraintdef(con.oid) INTO pk_def
      FROM pg_constraint con
      WHERE con.conrelid = 'public.${config.name}'::regclass AND con.contype = 'p';
    SELECT COALESCE(array_agg(format('ALTER TABLE public.${config.name} ADD CONSTRAINT %I %s', con.conname, pg_get_constraintdef(con.oid))), '{}')
      INTO fk_defs
      FROM pg_constraint con
      WHERE con.conrelid = 'public.${config.name}'::regclass AND con.contype = 'f';
    SELECT COALESCE(array_agg(pg_get_indexdef(i.indexrelid)), '{}') INTO idx_defs
      FROM pg_index i
      WHERE i.indrelid = 'public.${config.name}'::regclass
        AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid);
    SELECT COALESCE(array_agg(pg_get_triggerdef(t.oid)), '{}') INTO trg_defs
      FROM pg_trigger t
      WHERE t.tgrelid = 'public.${config.name}'::regclass AND NOT t.tgisinternal;
    -- An RLS table's policies, which neither LIKE nor the steps above carry
    SELECT COALESCE(array_agg(format('CREATE POLICY %I ON public.${config.name} AS %s FOR %s TO %s%s%s', p.polname,
        CASE WHEN p.polpermissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END,
        CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END,
        CASE WHEN p.polroles = '{0}' THEN 'public' ELSE (SELECT string_agg(quote_ident(r.rolname), ', ') FROM pg_roles r WHERE r.oid = ANY(p.polroles)) END,
        CASE WHEN p.polqual IS NOT NULL THEN ' USING (' || pg_get_expr(p.polqual, p.polrelid) || ')' ELSE '' END,
        CASE WHEN p.polwithcheck IS NOT NULL THEN ' WITH CHECK (' || pg_get_expr(p.polwithcheck, p.polrelid) || ')' ELSE '' END)), '{}')
      INTO pol_defs
      FROM pg_policy p
      WHERE p.polrelid = 'public.${config.name}'::regclass;

    -- 3. Move the original aside and create the partitioned table directly under the
    --    final name, so child partitions get clean names (${config.name}_p...).
    --    The original's indexes keep their (schema-wide) names: safe, because no index
    --    is created on the new table until the old one is dropped in step 5.
    ALTER TABLE ${config.name} RENAME TO ${config.name}_old;
    EXECUTE 'CREATE TABLE ${config.name} (LIKE ${config.name}_old INCLUDING ALL EXCLUDING INDEXES) PARTITION BY RANGE (${config.partitionColumn})';
    EXECUTE 'CREATE TABLE ${config.name}_default PARTITION OF ${config.name} DEFAULT';

    -- 4. Copy data (identical column order via LIKE); every row lands in DEFAULT until
    --    apply_retention() below creates the current ranges and moves rows over
    EXECUTE 'INSERT INTO ${config.name} SELECT * FROM ${config.name}_old';

    -- 5. Drop old (frees index/constraint names), replay PK + FKs + indexes + triggers + policies
    DROP TABLE ${config.name}_old;

    EXECUTE format('ALTER TABLE public.${config.name} ADD %s', pk_def);
    FOREACH ddl IN ARRAY fk_defs LOOP EXECUTE ddl; END LOOP;
    FOREACH ddl IN ARRAY idx_defs LOOP EXECUTE ddl; END LOOP;
    FOREACH ddl IN ARRAY trg_defs LOOP EXECUTE ddl; END LOOP;
    FOREACH ddl IN ARRAY pol_defs LOOP EXECUTE ddl; END LOOP;

    RAISE NOTICE '${config.name} converted to partitioned';
  END IF;
`;
}

/** One `(table, column, interval, retention)` row per config for the procedure's VALUES list. */
const configRow = (c: PartitionConfig): string =>
  `('${c.name}', '${c.partitionColumn}', interval '${c.interval}', ${c.period ? intervalOf(c.period) : 'NULL::interval'})`;

/** One product table's tombstone loop inside the procedure. */
const generateTombstoneSql = (table: string): string => `LOOP
    DELETE FROM ${table} t USING (
      SELECT d.ctid FROM ${table} d
      WHERE d.deleted_at < now() - ${intervalOf(tombstonePeriod.period)}
      LIMIT ${tombstoneBatchSize}
    ) due WHERE t.ctid = due.ctid;
    GET DIAGNOSTICS removed = ROW_COUNT;
    EXIT WHEN removed = 0;
    IF commit_batches THEN COMMIT; END IF;
  END LOOP;`;

/**
 * The retention procedure: first the app's steps (`appRetentionSteps`), whose failure ends the call. Then it drops
 * partitions older than the retention window, trims the DEFAULT partition, then creates partitions from the newest upper
 * bound through two intervals ahead.
 * Rows that landed in DEFAULT for a new range are moved out first, because Postgres refuses a
 * partition whose range the DEFAULT partition already holds rows for. Then soft-deletes the rows of an owned embedding
 * that no live host names and the rows the expiry rules age out, removes tombstones past the deleted-items period and
 * ends with the row sweeps. `commit_batches` is false only inside a transaction, where a COMMIT is refused.
 */
function generateRetentionProcedureSql(): string {
  return `CREATE OR REPLACE PROCEDURE public.${retentionProcedure}(commit_batches boolean DEFAULT true) LANGUAGE plpgsql AS $proc$
DECLARE
  cfg record;
  child record;
  removed bigint;
  lo timestamptz;
  hi timestamptz;
  part text;
BEGIN
  ${appStepsBlock}FOR cfg IN
    SELECT * FROM (VALUES
      ${partitionConfigs.map(configRow).join(',\n      ')}
    ) AS t(tbl, col, step, keep)
  LOOP
    lo := NULL;
    FOR child IN
      SELECT c.relname,
             substring(pg_get_expr(c.relpartbound, c.oid) from 'TO \\(''([^'']+)''\\)')::timestamptz AS hi
      FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = format('public.%I', cfg.tbl)::regclass
    LOOP
      IF child.hi IS NULL THEN
        -- DEFAULT partition: no range to drop, so age out its rows directly
        IF cfg.keep IS NOT NULL THEN
          EXECUTE format('DELETE FROM %I WHERE %I < now() - $1', child.relname, cfg.col) USING cfg.keep;
        END IF;
      ELSIF cfg.keep IS NOT NULL AND child.hi < now() - cfg.keep THEN
        EXECUTE format('DROP TABLE %I', child.relname);
      ELSE
        lo := greatest(lo, child.hi);
      END IF;
    END LOOP;

    -- Continue from the newest live partition, or start a fresh series at the current period
    IF lo IS NULL OR lo < now() - coalesce(cfg.keep, interval '0') THEN
      lo := date_trunc(CASE WHEN cfg.step >= interval '1 month' THEN 'month' ELSE 'week' END, now());
    END IF;

    WHILE lo < now() + 2 * cfg.step LOOP
      hi := lo + cfg.step;
      part := format('%s_p%s', cfg.tbl, to_char(lo, 'YYYYMMDD'));
      EXECUTE format('CREATE TEMP TABLE moved (LIKE %I)', cfg.tbl);
      EXECUTE format('WITH d AS (DELETE FROM %I WHERE %I >= $1 AND %I < $2 RETURNING *) INSERT INTO moved SELECT * FROM d',
        cfg.tbl || '_default', cfg.col, cfg.col) USING lo, hi;
      EXECUTE format('CREATE TABLE %I PARTITION OF %I FOR VALUES FROM (%L) TO (%L)', part, cfg.tbl, lo, hi);
      EXECUTE format('INSERT INTO %I SELECT * FROM moved', cfg.tbl);
      DROP TABLE moved;
      lo := hi;
    END LOOP;
  END LOOP;

  ${unreferencedBlock}${expiryBlock}-- Tombstones: a deleted product row goes for good after the deleted-items period, a batch at a time.
  ${tombstoneTables.map(generateTombstoneSql).join('\n  ')}

  -- Plain tables: retention by DELETE
  ${sweepRules.map((rule) => `DELETE FROM ${rule.table} WHERE ${agedSql(rule)};`).join('\n  ')}
END $proc$;`;
}

async function run(): Promise<SideEffectBlock> {
  const tableSetupSql = partitionConfigs.map(generateTablePartitionSql).join('\n');

  const migrationSql = `-- =============================================================================
-- Migration: Time-partitioned tables and in-database retention
-- =============================================================================
-- Converts the tables below to native range partitions and installs
-- apply_retention(), which the jobs worker's nightly retention job calls
-- over the admin connection to create partitions ahead, drop those past
-- retention and sweep the plain tables. No extension is needed here.
--
-- IMPORTANT: This creates a schema drift between Drizzle and the actual DB:
-- - Drizzle sees: regular tables with composite PKs
-- - PostgreSQL has: partitioned tables with composite PKs
--
-- This is intentional. Standard ALTER TABLE operations (ADD COLUMN, etc.)
-- work fine on partitioned tables. Only avoid operations that recreate tables.
--
${partitionConfigs.map((c) => `-- - ${c.name}: partitioned by ${c.partitionColumn} (${c.interval}, ${keptFor(c)} retention)`).join('\n')}
--
-- Any failure aborts the migration loudly: a swallowed error here previously
-- shipped databases where nothing was partitioned while everyone believed it was.
-- =============================================================================

-- pg_partman managed these partitions before; its partitions stay, its config goes.
DROP EXTENSION IF EXISTS pg_partman CASCADE;
DROP SCHEMA IF EXISTS partman CASCADE;

-- The procedure's earlier name, and its signature without arguments.
DROP PROCEDURE IF EXISTS public.maintain_partitions();
DROP PROCEDURE IF EXISTS public.apply_retention();

${generateRetentionProcedureSql()}

DO $$
DECLARE
  ddl text;
  pk_def text;
  pk_cols text[];
  idx_defs text[];
  fk_defs text[];
  trg_defs text[];
  pol_defs text[];
BEGIN
${tableSetupSql}
  -- Inside the migration's transaction, where a COMMIT is refused.
  CALL public.${retentionProcedure}(false);
  RAISE NOTICE 'Retention setup complete.';
END $$;
`;

  return {
    tag: 'retention_setup',
    title: 'Partitioned tables and apply_retention()',
    sql: migrationSql,
    notes: [
      ...appRetentionSteps.map(({ what, sql }) => `first, the app's step (${what}): ${sql.replace(/\s+/g, ' ')}`),
      ...partitionConfigs.map((config) => `${config.name}: ${config.interval} partitions, ${keptFor(config)} retention`),
      ...sweepRules.map((rule) => `${rule.table}: swept where ${agedSql(rule).replace(/\s+/g, ' ')}`),
      ...unreferencedRules.map(
        ({ table }) => `${table}: a row no live host names is soft-deleted after ${retention[unreferencedPeriod.period]} days`,
      ),
      ...expiryRules.map(
        (rule) => `${expiryTableOf(rule)}: soft-deleted where ${rule.aged({ after: intervalOf(rule.period) }).replace(/\s+/g, ' ')}`,
      ),
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Retention',
  produce: run,
};
