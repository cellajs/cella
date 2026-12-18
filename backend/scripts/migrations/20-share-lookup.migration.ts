// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { appConfig, type ProductEntityType, visitorViews } from 'shared';
import { entityTables } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

const findSharedRowFunctionName = 'find_shared_row';
const findLinkedRowFunctionName = 'find_linked_row';

/** What a lookup answers per row, in order; `entity_type` is the type of the table that held the code. */
type Answers = Record<string, 'varchar' | 'uuid'>;

/**
 * A read without a tenant, as the owner of the product tables: it answers ids for an exact code and nothing else.
 * It probes every table of `types` by the unique index of `codeColumn`: a hit and a miss do the same work.
 */
const lookupFunctionSql = (functionName: string, codeColumn: string, types: readonly ProductEntityType[], answers: Answers) => {
  const fields = Object.entries(answers);
  const probes = types.map((type) => {
    const selected = fields.map(([field, sqlType]) => (field === 'entity_type' ? `'${type}'::varchar` : `${field}::${sqlType}`));
    return `SELECT ${selected.join(', ')} FROM public.${getTableName(entityTables[type])} WHERE ${codeColumn} = p_code`;
  });
  // An app without such a type keeps a function that finds nothing: its GRANT statement and the verify name it.
  const nothing = `SELECT ${fields.map(([, sqlType]) => `NULL::${sqlType}`).join(', ')} WHERE false`;

  return `CREATE OR REPLACE FUNCTION public.${functionName}(p_code varchar)
RETURNS TABLE (${fields.map(([field, sqlType]) => `${field} ${sqlType}`).join(', ')})
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  ${probes.length > 0 ? probes.join('\n  UNION ALL ') : nothing};
$$;
--> statement-breakpoint
ALTER FUNCTION public.${functionName}(varchar) OWNER TO admin_role;`;
};

/**
 * `find_shared_row(code)` finds the row a share code opens, `find_linked_row(code)` the row a link code names.
 * Neither opens a row: the read under the tenant it answers decides.
 */
function run(): SideEffectBlock {
  const shareable = appConfig.productEntityTypes.filter((type) => visitorViews[type]);
  const linked = appConfig.productEntityTypes;

  const migrationSql = `-- Code lookups: find_shared_row(code) and find_linked_row(code), as the owner of the product tables
${lookupFunctionSql(findSharedRowFunctionName, 'share_code', shareable, { tenant_id: 'varchar', entity_type: 'varchar', id: 'uuid' })}
--> statement-breakpoint
${lookupFunctionSql(findLinkedRowFunctionName, 'link_code', linked, { tenant_id: 'varchar', organization_id: 'uuid', entity_type: 'varchar', id: 'uuid' })}`;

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
