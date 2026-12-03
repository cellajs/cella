import { getTableName } from 'drizzle-orm';
import { bindingTables } from '#/db/binding-columns';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** The tables and SQL columns of one product binding's touch; `publishedColumn` is null for a type with no drafts. */
interface BoundHostTables {
  tableName: string;
  hostTableName: string;
  bindingColumn: string;
  boundVersionColumn: string;
  publishedColumn: string | null;
}

const events = [
  { event: 'INSERT', rows: 'NEW TABLE AS changed', suffix: 'insert' },
  { event: 'UPDATE', rows: 'OLD TABLE AS previous NEW TABLE AS changed', suffix: 'update' },
  { event: 'DELETE', rows: 'OLD TABLE AS changed', suffix: 'delete' },
] as const;

/** One binding's function and its three statement triggers, named after the bound table. */
export const boundHostTrigger = (tables: BoundHostTables) => ({
  ...tables,
  functionName: `touch_bound_host_${tables.tableName}`,
  triggers: events.map((entry) => ({ ...entry, triggerName: `${tables.tableName}_touch_bound_host_${entry.suffix}` })),
});

/** The touch of each product binding; the verify block asserts them all. */
export const boundHostTriggers = bindingTables.map(({ boundTable, hostTable, bindingColumn, versionColumn, publishedColumn }) =>
  boundHostTrigger({
    tableName: getTableName(boundTable),
    hostTableName: getTableName(hostTable),
    bindingColumn: bindingColumn.name,
    boundVersionColumn: versionColumn.name,
    publishedColumn: publishedColumn?.name ?? null,
  }),
);

/**
 * One binding's touch: every statement that writes bound rows moves the version column on each live host they name, with a
 * server `stx` merged into the host's own. The worker then records the host's change, and a tab whose own write the host
 * last was still takes it. Hosts lock in id order, as every other write of product rows locks them. The removal of a
 * tombstone tells no one, as the worker keeps it silent. A row keeps its host: an update that changes the column fails,
 * except on a draft, which takes its host as it publishes.
 */
export function boundHostTriggerSql({
  tableName,
  hostTableName,
  bindingColumn,
  boundVersionColumn,
  publishedColumn,
  functionName,
  triggers,
}: ReturnType<typeof boundHostTrigger>) {
  const hostIds = `SELECT changed.${bindingColumn} FROM changed WHERE changed.${bindingColumn} IS NOT NULL AND (TG_OP <> 'DELETE' OR changed.deleted_at IS NULL)`;
  const mayBind = publishedColumn ? `previous.${bindingColumn} IS NULL AND previous.${publishedColumn} IS NULL` : 'false';
  const createTriggers = triggers.map(
    ({ event, rows, triggerName }) => `DROP TRIGGER IF EXISTS ${triggerName} ON public.${tableName};
CREATE TRIGGER ${triggerName} AFTER ${event} ON public.${tableName}
  REFERENCING ${rows} FOR EACH STATEMENT EXECUTE FUNCTION public.${functionName}();`,
  );
  return `CREATE OR REPLACE FUNCTION public.${functionName}() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF EXISTS (
      SELECT 1 FROM previous JOIN changed ON changed.id = previous.id
      WHERE changed.${bindingColumn} IS DISTINCT FROM previous.${bindingColumn} AND NOT (${mayBind})
    ) THEN
      RAISE EXCEPTION 'A bound row of ${tableName} changed its host: a row takes its host at create or at its publish, once.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  PERFORM 1 FROM public.${hostTableName} host
  WHERE host.id IN (${hostIds}) AND host.deleted_at IS NULL ORDER BY host.id FOR NO KEY UPDATE;
  UPDATE public.${hostTableName} host
  SET ${boundVersionColumn} = host.${boundVersionColumn} + 1,
    stx = COALESCE(host.stx, '{}'::jsonb) || jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'server')
  WHERE host.id IN (${hostIds}) AND host.deleted_at IS NULL;
  RETURN NULL;
END $fn$;
${createTriggers.join('\n')}`;
}

async function run(): Promise<SideEffectBlock> {
  if (boundHostTriggers.length === 0) return { tag: 'bound_hosts', title: 'Host touch of bound rows', sql: '' };
  return {
    tag: 'bound_hosts',
    title: 'Host touch of bound rows',
    sql: `-- Bound hosts: a write of a bound row moves its host's bound version, which the host's readers hear of.
${boundHostTriggers.map(boundHostTriggerSql).join('\n\n')}
`,
    notes: boundHostTriggers.map(({ tableName, hostTableName }) => `${tableName} touches ${hostTableName}`),
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Bound hosts',
  produce: run,
};
