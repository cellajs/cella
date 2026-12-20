// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { storedKeysOf } from '#/db/immutability-triggers';
import { holdsReplaceableFiles, storageColumnsOf } from '#/db/storage-columns';
import { entityTables } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** One statement-level delete trigger per entity table, with its function. */
export const deletionQueueTriggers = Object.entries(entityTables).map(([entityType, table]) => {
  const tableName = getTableName(table);
  return { entityType, tableName, triggerName: `${tableName}_queue_deleted_storage`, functionName: `queue_deleted_storage_${tableName}` };
});

/** One row-level update trigger per file table that takes a replace, with its function. */
export const replacedStorageTriggers = deletionQueueTriggers
  .filter(({ tableName }) => holdsReplaceableFiles(tableName))
  .map(({ entityType, tableName }) => ({
    entityType,
    tableName,
    triggerName: `${tableName}_queue_replaced_storage`,
    functionName: `queue_replaced_storage_${tableName}`,
  }));

/** The tenant and organization id columns of a deleted row in the transition table `gone`. */
const ownerColumns = (entityType: string): string => {
  if (entityType === 'user') return 'NULL, NULL';
  if (entityType === 'organization') return 'gone.tenant_id, gone.id';
  return 'gone.tenant_id, gone.organization_id';
};

/**
 * Queues each deleted row's storage columns, FK cascades included: Postgres runs a referential action as a `DELETE`.
 * Runs as `admin_role`, the queue's owner: `runtime_role` may not write the queue and queues only rows it deleted.
 */
function generateTriggerSql({ entityType, tableName, triggerName, functionName }: (typeof deletionQueueTriggers)[number]): string {
  const columns = storageColumnsOf(tableName);
  const storage = columns.length > 0 ? `jsonb_build_object(${columns.map((column) => `'${column}', gone.${column}`).join(', ')})` : `'{}'::jsonb`;
  return `CREATE OR REPLACE FUNCTION public.${functionName}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
BEGIN
  INSERT INTO public.deleted_storage (entity_type, entity_id, tenant_id, organization_id, storage)
  SELECT '${entityType}', gone.id, ${ownerColumns(entityType)}, ${storage} FROM gone;
  RETURN NULL;
END $fn$;
ALTER FUNCTION public.${functionName}() OWNER TO admin_role;
CREATE OR REPLACE TRIGGER ${triggerName} AFTER DELETE ON public.${tableName}
  REFERENCING OLD TABLE AS gone FOR EACH STATEMENT EXECUTE FUNCTION public.${functionName}();`;
}

/**
 * Queues the files a replace took from a row, once a stored key left its `keys`: a link, which stores local keys, queues nothing.
 * Runs as `admin_role`, as the delete triggers do.
 */
function generateReplaceTriggerSql({ entityType, tableName, triggerName, functionName }: (typeof replacedStorageTriggers)[number]): string {
  return `CREATE OR REPLACE FUNCTION public.${functionName}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
BEGIN
  IF NOT NEW.keys @> ${storedKeysOf('keys')} THEN
    INSERT INTO public.deleted_storage (entity_type, entity_id, tenant_id, organization_id, storage, replaced)
    VALUES ('${entityType}', OLD.id, OLD.tenant_id, OLD.organization_id, jsonb_build_object('bucket_name', OLD.bucket_name, 'keys', OLD.keys), true);
  END IF;
  RETURN NULL;
END $fn$;
ALTER FUNCTION public.${functionName}() OWNER TO admin_role;
CREATE OR REPLACE TRIGGER ${triggerName} AFTER UPDATE OF keys ON public.${tableName}
  FOR EACH ROW WHEN (OLD.keys IS DISTINCT FROM NEW.keys) EXECUTE FUNCTION public.${functionName}();`;
}

async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Deletion queue: every entity table records what a deleted row stored outside it
-- (files, collaborative documents) in deleted_storage, for the deleted-storage-cleanup job. A file table whose rows
-- take a replace also records the files a row gave up.
-- The queue belongs to admin_role, the owner of its definer triggers, whichever login migrates: a delete later in this
-- migration fires them.
ALTER TABLE public.deleted_storage OWNER TO admin_role;

${[...deletionQueueTriggers.map(generateTriggerSql), ...replacedStorageTriggers.map(generateReplaceTriggerSql)].join('\n\n')}
`;

  return {
    tag: 'deletion_queue',
    title: 'Delete and replace triggers feeding deleted_storage',
    sql: migrationSql,
    notes: [
      ...deletionQueueTriggers.map(({ tableName }) => `${tableName}: ${storageColumnsOf(tableName).join(', ') || 'id only'}`),
      ...replacedStorageTriggers.map(({ tableName }) => `${tableName}: replaced keys`),
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Deletion queue',
  produce: run,
};
