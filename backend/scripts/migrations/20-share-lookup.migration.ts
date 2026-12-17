// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { appConfig, visitorViews } from 'shared';
import { entityTables } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

const findSharedRowFunctionName = 'find_shared_row';

/**
 * `find_shared_row(code)`, the one read without a tenant, answers ids for an exact code and nothing else.
 * It probes every shareable table by its unique code index: a hit and a miss do the same work.
 */
function run(): SideEffectBlock {
  const shareable = appConfig.productEntityTypes.filter((type) => visitorViews[type]);
  const probes = shareable.map(
    (type) => `SELECT tenant_id::varchar, '${type}'::varchar, id FROM public.${getTableName(entityTables[type])} WHERE share_code = p_code`,
  );
  // An app without a shareable type keeps a function that finds nothing: its GRANT statement and the verify name it.
  const body = probes.length > 0 ? probes.join('\n  UNION ALL ') : 'SELECT NULL::varchar, NULL::varchar, NULL::uuid WHERE false';

  const migrationSql = `-- Share lookup: find_shared_row(code), as the owner of the shareable product tables
CREATE OR REPLACE FUNCTION public.${findSharedRowFunctionName}(p_code varchar)
RETURNS TABLE (tenant_id varchar, entity_type varchar, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  ${body};
$$;
--> statement-breakpoint
ALTER FUNCTION public.${findSharedRowFunctionName}(varchar) OWNER TO admin_role;`;

  return {
    tag: 'share_lookup',
    title: 'Share lookup, find_shared_row',
    sql: migrationSql,
    notes: [`Function: ${findSharedRowFunctionName}(varchar), SECURITY DEFINER, shareable tables (${shareable.length}): ${shareable.join(', ')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Share lookup',
  produce: run,
};
