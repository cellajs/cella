import { getTableName } from 'drizzle-orm';
import { appConfig } from 'shared';
import { bindingColumnOf, boundVersionColumnOf } from '#/db/binding-columns';
import { getEntityTable } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** The tables and SQL columns of one product binding's touch. */
interface BoundHostTables {
  tableName: string;
  hostTableName: string;
  bindingColumn: string;
  boundVersionColumn: string;
}

const events = [
  { event: 'INSERT', rows: 'NEW', suffix: 'insert' },
  { event: 'UPDATE', rows: 'NEW', suffix: 'update' },
  { event: 'DELETE', rows: 'OLD', suffix: 'delete' },
] as const;

/** One binding's function and its three statement triggers, named after the bound table. */
export const boundHostTrigger = (tables: BoundHostTables) => ({
  ...tables,
  functionName: `touch_bound_host_${tables.tableName}`,
  triggers: events.map((entry) => ({ ...entry, triggerName: `${tables.tableName}_touch_bound_host_${entry.suffix}` })),
});

/**
 * The touch of each product binding; the verify block asserts them all.
 * @throws Error for a binding whose tables lack the columns, as the API refuses it at load
 */
export const boundHostTriggers = (appConfig.productBindings ?? []).map(({ boundProductType, hostProductType }) => {
  const boundTable = getEntityTable(boundProductType);
  const hostTable = getEntityTable(hostProductType);
  const bindingColumn = bindingColumnOf(boundTable)?.name;
  const boundVersionColumn = boundVersionColumnOf(hostTable)?.name;
  if (!bindingColumn || !boundVersionColumn)
    throw new Error(`bound hosts: the binding of ${boundProductType} lacks its column or its host's version`);
  return boundHostTrigger({ tableName: getTableName(boundTable), hostTableName: getTableName(hostTable), bindingColumn, boundVersionColumn });
});

/**
 * One binding's touch: every statement that writes bound rows moves the version column on each host they name, with a
 * server `stx`. The worker then records the host's change, and a tab whose own write the host last was still takes it.
 * The `stx` keeps the host's field timestamps, which merge later writes.
 */
export function boundHostTriggerSql({
  tableName,
  hostTableName,
  bindingColumn,
  boundVersionColumn,
  functionName,
  triggers,
}: ReturnType<typeof boundHostTrigger>) {
  const stx = `jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'server', 'fieldTimestamps', COALESCE(host.stx->'fieldTimestamps', '{}'::jsonb))`;
  const createTriggers = triggers.map(
    ({ event, rows, triggerName }) => `DROP TRIGGER IF EXISTS ${triggerName} ON public.${tableName};
CREATE TRIGGER ${triggerName} AFTER ${event} ON public.${tableName}
  REFERENCING ${rows} TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION public.${functionName}();`,
  );
  return `CREATE OR REPLACE FUNCTION public.${functionName}() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  UPDATE public.${hostTableName} host SET ${boundVersionColumn} = host.${boundVersionColumn} + 1, stx = ${stx}
  WHERE host.id IN (SELECT DISTINCT changed.${bindingColumn} FROM changed WHERE changed.${bindingColumn} IS NOT NULL);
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
