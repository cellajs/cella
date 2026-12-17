// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { productBindingTables } from '#/db/bound-host-columns';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** SQL names of one product binding's touch; `publishedColumn` is null for a type without drafts. */
interface BoundHostTables {
  tableName: string;
  hostTableName: string;
  boundHostColumn: string;
  boundCounterColumn: string;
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

/** The touch of each product binding. */
export const boundHostTriggers = productBindingTables.map(({ boundTable, hostTable, boundHostColumn, counterColumn, publishedColumn }) =>
  boundHostTrigger({
    tableName: getTableName(boundTable),
    hostTableName: getTableName(hostTable),
    boundHostColumn: boundHostColumn.name,
    boundCounterColumn: counterColumn.name,
    publishedColumn: publishedColumn?.name ?? null,
  }),
);

/**
 * One binding's touch: each statement that writes bound rows moves the bound counter of each existing host it names.
 * A draft touches no host: the write that publishes it does, and one that takes a published row back.
 * Hosts lock in id order, the order every other write of product rows takes; a tombstone's removal touches no host.
 * A row keeps its host: an update that changes it fails, except on a draft without a host, which may take one.
 */
export function boundHostTriggerSql({
  tableName,
  hostTableName,
  boundHostColumn,
  boundCounterColumn,
  publishedColumn,
  functionName,
  triggers,
}: ReturnType<typeof boundHostTrigger>) {
  const isPublished = (row: string) => (publishedColumn ? `${row}.${publishedColumn} IS NOT NULL` : 'true');
  const mayBind = publishedColumn ? `previous.${boundHostColumn} IS NULL AND previous.${publishedColumn} IS NULL` : 'false';
  const createTriggers = triggers.map(
    ({ event, rows, triggerName }) => `DROP TRIGGER IF EXISTS ${triggerName} ON public.${tableName};
CREATE TRIGGER ${triggerName} AFTER ${event} ON public.${tableName}
  REFERENCING ${rows} FOR EACH STATEMENT EXECUTE FUNCTION public.${functionName}();`,
  );
  return `CREATE OR REPLACE FUNCTION public.${functionName}() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  host_ids uuid[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF EXISTS (
      SELECT 1 FROM previous JOIN changed ON changed.id = previous.id
      WHERE changed.${boundHostColumn} IS DISTINCT FROM previous.${boundHostColumn} AND NOT (${mayBind})
    ) THEN
      RAISE EXCEPTION 'A bound row of ${tableName} changed its host: a row takes its host at create or at its publish, once.'
        USING ERRCODE = 'check_violation';
    END IF;
    host_ids := ARRAY(
      SELECT changed.${boundHostColumn} FROM changed JOIN previous ON previous.id = changed.id
      WHERE ${isPublished('changed')} OR ${isPublished('previous')}
    );
  ELSE
    host_ids := ARRAY(
      SELECT changed.${boundHostColumn} FROM changed
      WHERE ${isPublished('changed')} AND (TG_OP = 'INSERT' OR changed.deleted_at IS NULL)
    );
  END IF;
  PERFORM 1 FROM public.${hostTableName} host
  WHERE host.id = ANY (host_ids) AND host.deleted_at IS NULL ORDER BY host.id FOR NO KEY UPDATE;
  UPDATE public.${hostTableName} host
  SET ${boundCounterColumn} = host.${boundCounterColumn} + 1,
    stx = host.stx || jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'server')
  WHERE host.id = ANY (host_ids) AND host.deleted_at IS NULL;
  RETURN NULL;
END $fn$;
${createTriggers.join('\n')}`;
}

async function run(): Promise<SideEffectBlock> {
  return {
    tag: 'bound_hosts',
    title: 'Host touch of bound rows',
    sql: boundHostTriggers.length
      ? `-- Bound hosts: a write of a bound row moves its host's bound counter, which the host's readers hear of.
${boundHostTriggers.map(boundHostTriggerSql).join('\n\n')}
`
      : '',
    notes: boundHostTriggers.map(({ tableName, hostTableName }) => `${tableName} touches ${hostTableName}`),
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Bound hosts',
  produce: run,
};
