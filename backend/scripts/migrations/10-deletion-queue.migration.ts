// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { storedKeysOf } from '#/db/immutability-triggers';
import { functionSql, literal, triggerSql } from '#/db/sql-objects';
import { holdsReplaceableFiles, storageColumnsOf } from '#/db/storage-columns';
import { entityTables } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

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
function deleteTriggerSql(entityType: string, tableName: string): string {
  const name = `queue_deleted_storage_${tableName}`;
  const columns = storageColumnsOf(tableName);
  const storage =
    columns.length > 0 ? `jsonb_build_object(${columns.map((column) => `${literal(column)}, gone.${column}`).join(', ')})` : `'{}'::jsonb`;
  const body = `BEGIN
  INSERT INTO public.deleted_storage (entity_type, entity_id, tenant_id, organization_id, storage)
  SELECT ${literal(entityType)}, gone.id, ${ownerColumns(entityType)}, ${storage} FROM gone;
  RETURN NULL;
END;`;
  return [
    functionSql({ name, returns: 'trigger', language: 'plpgsql', security: 'definer', body }),
    triggerSql({
      name: `${tableName}_queue_deleted_storage`,
      table: tableName,
      event: 'AFTER DELETE',
      oldTable: 'gone',
      forEach: 'STATEMENT',
      function: name,
    }),
  ].join('\n');
}

/**
 * Queues the files a replace took from a row, once a stored key left its `keys`: a link, which stores local keys, queues nothing.
 * Runs as `admin_role`, as the delete triggers do.
 */
function replaceTriggerSql(entityType: string, tableName: string): string {
  const name = `queue_replaced_storage_${tableName}`;
  const body = `BEGIN
  IF NOT NEW.keys @> ${storedKeysOf('keys')} THEN
    INSERT INTO public.deleted_storage (entity_type, entity_id, tenant_id, organization_id, storage, replaced)
    VALUES (${literal(entityType)}, OLD.id, OLD.tenant_id, OLD.organization_id, jsonb_build_object('bucket_name', OLD.bucket_name, 'keys', OLD.keys), true);
  END IF;
  RETURN NULL;
END;`;
  const trigger = triggerSql({
    name: `${tableName}_queue_replaced_storage`,
    table: tableName,
    event: 'AFTER UPDATE OF keys',
    forEach: 'ROW',
    when: 'OLD.keys IS DISTINCT FROM NEW.keys',
    function: name,
  });
  return [functionSql({ name, returns: 'trigger', language: 'plpgsql', security: 'definer', body }), trigger].join('\n');
}

async function run(): Promise<SideEffectBlock> {
  const tables = Object.entries(entityTables).map(([entityType, table]) => ({ entityType, tableName: getTableName(table) }));
  const replaceable = tables.filter(({ tableName }) => holdsReplaceableFiles(tableName));

  const migrationSql = `-- Deletion queue: every entity table records what a deleted row stored outside it
-- (files, collaborative documents) in deleted_storage, for the deleted-storage-cleanup job. A file table whose rows
-- take a replace also records the files a row gave up.

${[
  ...tables.map(({ entityType, tableName }) => deleteTriggerSql(entityType, tableName)),
  ...replaceable.map(({ entityType, tableName }) => replaceTriggerSql(entityType, tableName)),
].join('\n\n')}
`;

  return {
    tag: 'deletion_queue',
    title: 'Delete and replace triggers feeding deleted_storage',
    sql: migrationSql,
    notes: [
      ...tables.map(({ tableName }) => `${tableName}: ${storageColumnsOf(tableName).join(', ') || 'id only'}`),
      ...replaceable.map(({ tableName }) => `${tableName}: replaced keys`),
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Deletion queue',
  produce: run,
};
