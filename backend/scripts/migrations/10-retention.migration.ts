import { getColumns, getTableName } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { appRetentionSteps } from '#/db/app-retention-steps';
import { channelTables } from '#/db/channel-tables';
import { appPartitionConfigs, appSweepRules, productTables } from '#/db/product-tables';
import type { PartitionConfig, SweepRule } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

const { retention } = appConfig;

/** A period of `appConfig.retention` as a SQL interval literal. */
const days = (count: number) => `interval '${count} days'`;

// Catalog cloning avoids a duplicate schema definition. The parity test verifies each table,
// partition-column PK, and required non-null control column against Drizzle metadata.
const cellaPartitionConfigs: PartitionConfig[] = [
  { name: 'activities', partitionColumn: 'created_at', interval: '1 week', retention: `${retention.activityDays} days` },
  { name: 'seen_by', partitionColumn: 'created_at', interval: '1 week', retention: `${retention.activityDays} days` },
  // Per-user notification inbox, aligned with seen_by so retention needs no sweep job.
  { name: 'notifications', partitionColumn: 'created_at', interval: '1 week', retention: `${retention.activityDays} days` },
];

/** Cella's entries followed by the app's (`appPartitionConfigs` in product-tables.ts); the verify block and parity test read this list. */
export const partitionConfigs: PartitionConfig[] = [
  ...cellaPartitionConfigs,
  ...appPartitionConfigs.map(({ table, ...config }) => ({ name: getTableName(table), ...config })),
];

/** The condition under which `column` of the swept table names no row of any of `tables`; true without a table. */
const namesNoRowOf = (tables: string[], column: string, cast = ''): string =>
  tables.map((table) => `NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.id${cast} = ${column})`).join(' AND ') || 'true';

const channelTableNames = Object.values(channelTables).map((table) => getTableName(table()));

/** Product tables, whose tombstones go after `deletedItemsDays`; their deletes feed the deletion queue. */
const tombstoneTables = Object.values(productTables).map((table) => getTableName(table()));

/**
 * Plain tables swept row by row by the same procedure: too small to justify partitions, and a plain `id` primary key
 * keeps them referenceable. The app's rules (`appSweepRules` in product-tables.ts) follow cella's.
 */
const sweepRules: SweepRule[] = [
  { table: 'sessions', aged: `coalesce(revoked_at, expires_at) < now() - ${days(retention.sessionDaysAfterExpiry)}` },
  { table: 'tokens', aged: `expires_at < now() - ${days(retention.tokenDaysAfterExpiry)}` },
  { table: 'devices', aged: `last_sign_in_at < now() - ${days(retention.deviceDaysSinceSignIn)}` },
  {
    table: 'devices',
    aged: `(user_id, device_id_hash) IN (SELECT user_id, device_id_hash FROM (SELECT user_id, device_id_hash,
      row_number() OVER (PARTITION BY user_id ORDER BY last_sign_in_at DESC) AS position FROM devices) ranked
      WHERE position > ${appConfig.maxDevicesPerUser})`,
  },
  { table: 'api_keys', aged: `coalesce(revoked_at, expires_at) < now() - ${days(retention.apiKeyDaysAfterEnd)}` },
  { table: 'passkey_challenges', aged: 'expires_at < now()' },
  { table: 'oidc_payloads', aged: `expires_at < now() OR consumed_at < now() - ${days(retention.oidcPayloadDaysAfterUse)}` },
  { table: 'requests', aged: `created_at < now() - ${days(retention.requestDays)}` },
  // A pending invitation ages from its last mail, or from its creation when none went out. A declined one goes when
  // its hold ends. A held one never ages: it goes with its draft channel.
  {
    table: 'invitations',
    aged: `(status = 'pending' AND coalesce(mailed_at, created_at) < now() - ${days(retention.invitationDays)})
      OR (status = 'declined' AND status_changed_at < now() - ${days(retention.declinedInvitationHoldDays)})`,
  },
  { table: 'rate_limits', aged: `expire < now() - ${days(retention.rateLimitDaysAfterWindow)}` },
  // An LTI connection stays pending only while its platform answers the registration: one left over is a failed one.
  { table: 'connections', aged: `kind = 'lti' AND status = 'pending' AND created_at < now() - ${days(retention.pendingLtiConnectionDays)}` },
  // An account an LTI member import made for someone who never launched goes once nothing holds it: no membership, and
  // the connection that made it is gone. Its actor goes too: such an account wrote nothing.
  {
    table: 'actors',
    aged: `kind = 'user' AND last_sign_in_at IS NULL
      AND id IN (SELECT user_id FROM identities WHERE kind = 'lti' AND last_sign_in_at IS NULL AND connection_id IS NULL
        AND created_at < now() - ${days(retention.unlaunchedLtiAccountDays)})
      AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = actors.id)`,
  },
  { table: 'push_subscriptions', aged: `last_seen_at < now() - ${days(retention.pushSubscriptionDaysUnseen)}` },
  {
    table: 'push_subscriptions',
    aged: `id IN (SELECT id FROM (SELECT id,
      row_number() OVER (PARTITION BY user_id ORDER BY last_seen_at DESC, id DESC) AS position FROM push_subscriptions) ranked
      WHERE position > ${appConfig.maxPushSubscriptionsPerUser})`,
  },
  // Counters of a removed channel or product: the CDC worker writes them and nothing else deletes them.
  { table: 'channel_counters', aged: namesNoRowOf(channelTableNames, 'channel_counters.channel_key', '::text') },
  { table: 'product_counters', aged: namesNoRowOf(tombstoneTables, 'product_counters.product_id') },
  ...appSweepRules,
];

/** Tombstones one batch removes; a commit between batches keeps each transaction small for the CDC worker. */
const tombstoneBatchSize = 1000;

/** A host column through which a live host row keeps an embedded row: an id array, or the one id of a hydrated reference. */
interface HostReference {
  table: string;
  column: string;
  isArray: boolean;
}

/** The table of an owned embedding with every host column that names its rows: an embedding of any lifecycle keeps a row. */
export interface UnreferencedRule {
  table: string;
  hosts: HostReference[];
}

/** One rule per product type that `appConfig.productEmbeddings` embeds with lifecycle `owned`; throws on a host column no table holds. */
function resolveUnreferencedRules(): UnreferencedRule[] {
  const embeddings = appConfig.productEmbeddings;
  const ownedTypes = new Set(embeddings.filter(({ lifecycle }) => lifecycle === 'owned').map(({ embeddedProductType }) => embeddedProductType));

  return [...ownedTypes].map((embeddedType) => ({
    table: getTableName(productTables[embeddedType]()),
    hosts: embeddings
      .filter(({ embeddedProductType }) => embeddedProductType === embeddedType)
      .map(({ hostProductType, hostColumn }) => {
        const hostTable = productTables[hostProductType]();
        // Widened for the column the config names.
        const columns: Record<string, AnyPgColumn> = getColumns(hostTable);
        const column = columns[hostColumn] ?? columns[`${hostColumn}Id`];
        if (!column) throw new Error(`productEmbeddings: column "${hostColumn}" not found on "${hostProductType}" table`);
        return { table: getTableName(hostTable), column: column.name, isArray: hostColumn in columns };
      }),
  }));
}

const unreferencedRules = resolveUnreferencedRules();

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
      WHERE e.deleted_at IS NULL AND e.created_at < now() - ${days(retention.unreferencedItemsDays)}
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

/** The procedure's opening block for the app's steps; empty without one, which leaves the procedure as it was. */
const appStepsBlock =
  appRetentionSteps.length === 0
    ? ''
    : `-- The app's steps, before anything ages out (appRetentionSteps in app-retention-steps.ts).
  ${appRetentionSteps.map((step) => `${step};`).join('\n  ')}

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
  `('${c.name}', '${c.partitionColumn}', interval '${c.interval}', ${c.retention ? `interval '${c.retention}'` : 'NULL::interval'})`;

/** One product table's tombstone loop inside the procedure. */
const generateTombstoneSql = (table: string): string => `LOOP
    DELETE FROM ${table} t USING (
      SELECT d.ctid FROM ${table} d
      WHERE d.deleted_at < now() - ${days(retention.deletedItemsDays)}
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
 * that no live host names, removes tombstones past the deleted-items period and ends with the row sweeps. `commit_batches` is false only inside a transaction, where a COMMIT is refused.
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

  ${unreferencedBlock}-- Tombstones: a deleted product row goes for good after the deleted-items period, a batch at a time.
  ${tombstoneTables.map(generateTombstoneSql).join('\n  ')}

  -- Plain tables: retention by DELETE
  ${sweepRules.map(({ table, aged }) => `DELETE FROM ${table} WHERE ${aged};`).join('\n  ')}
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
${partitionConfigs
  .map((c) => `-- - ${c.name}: partitioned by ${c.partitionColumn} (${c.interval}, ${c.retention ?? 'indefinite'} retention)`)
  .join('\n')}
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
      ...appRetentionSteps.map((step) => `first, the app's step: ${step.replace(/\s+/g, ' ')}`),
      ...partitionConfigs.map((config) => `${config.name}: ${config.interval} partitions, ${config.retention ?? 'indefinite'} retention`),
      ...sweepRules.map(({ table, aged }) => `${table}: swept where ${aged.replace(/\s+/g, ' ')}`),
      ...unreferencedRules.map(({ table }) => `${table}: a row no live host names is soft-deleted after ${retention.unreferencedItemsDays} days`),
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Retention',
  produce: run,
};
