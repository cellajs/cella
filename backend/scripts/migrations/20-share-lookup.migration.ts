// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { appConfig, type ProductEntityType, visitorViews } from 'shared';
import { functionSql, inPublic, literal } from '#/db/sql-objects';
import { entityTables } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

const findSharedRowFunctionName = 'find_shared_row';
const findLinkedRowFunctionName = 'find_linked_row';

/** What a lookup returns per row, in order; `entity_type` is the type of the table that held the code. */
type ResultColumns = Record<string, 'varchar' | 'uuid'>;

/**
 * A read without a tenant, as the owner of the product tables: it returns ids for an exact code and nothing else.
 * It probes every table of `types` by the unique index of `link_code`: a hit and a miss do the same work.
 */
const lookupFunctionSql = (name: string, where: string, types: readonly ProductEntityType[], columns: ResultColumns) => {
  const fields = Object.entries(columns);
  const probes = types.map((type) => {
    const selected = fields.map(([field, sqlType]) => (field === 'entity_type' ? `${literal(type)}::varchar` : `${field}::${sqlType}`));
    return `SELECT ${selected.join(', ')} FROM ${inPublic(getTableName(entityTables[type]))} WHERE ${where}`;
  });
  // An app without such a type keeps a function that finds nothing: its GRANT statement and the verify name it.
  const nothing = `SELECT ${fields.map(([, sqlType]) => `NULL::${sqlType}`).join(', ')} WHERE false`;

  return functionSql({
    name,
    params: 'p_code varchar',
    returns: `TABLE (${fields.map(([field, sqlType]) => `${field} ${sqlType}`).join(', ')})`,
    language: 'sql',
    attributes: 'STABLE',
    security: 'definer',
    body: `  ${probes.length > 0 ? probes.join('\n  UNION ALL ') : nothing};`,
  });
};

/**
 * `find_linked_row(code)` finds the row a link code identifies, `find_shared_row(code)` only where that row is shared.
 * Neither opens a row: the read under the tenant it returns decides.
 */
function run(): SideEffectBlock {
  const shareable = appConfig.productEntityTypes.filter((type) => visitorViews[type]);
  const linked = appConfig.productEntityTypes;

  const migrationSql = `-- Code lookups: find_shared_row(code) and find_linked_row(code), as the owner of the product tables
${lookupFunctionSql(findSharedRowFunctionName, 'link_code = p_code AND shared', shareable, { organization_id: 'uuid', entity_type: 'varchar', id: 'uuid' })}
--> statement-breakpoint
${lookupFunctionSql(findLinkedRowFunctionName, 'link_code = p_code', linked, { organization_id: 'uuid', entity_type: 'varchar', id: 'uuid' })}`;

  return {
    tag: 'share_lookup',
    title: 'Code lookups, find_shared_row and find_linked_row',
    sql: migrationSql,
    notes: [
      `Function: ${findSharedRowFunctionName}(varchar), SECURITY DEFINER, shareable tables (${shareable.length}): ${shareable.join(', ')}`,
      `Function: ${findLinkedRowFunctionName}(varchar), SECURITY DEFINER, product tables (${linked.length}): ${linked.join(', ')}`,
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Share lookup',
  produce: run,
};
