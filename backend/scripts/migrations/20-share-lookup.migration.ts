import { getTableName } from 'drizzle-orm';
import { appConfig, visitorViews } from 'shared';
import { shareCodeLength } from 'shared/share-link';
import { entityTables } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

export const findSharedRowFunctionName = 'find_shared_row';

/**
 * `find_shared_row(code)`: the tenant, type and id of the row a share code opens, the one read without a tenant. It
 * runs as `admin_role`, the owner the tenant policy does not bind, and probes every shareable table by its unique code
 * index: a hit and a miss do the same work. It answers ids for an exact code and nothing else. The visitor's read runs
 * after it, in the row's tenant, where the permission engine decides.
 */
function run(): SideEffectBlock {
  const shareable = appConfig.productEntityTypes.filter((type) => visitorViews[type]);
  const probes = shareable.map(
    (type) => `SELECT tenant_id::varchar, '${type}'::varchar, id FROM public.${getTableName(entityTables[type])} WHERE share_code = p_code`,
  );
  // An app without a shareable type keeps a function that finds nothing: its grant and the verify name it.
  const body = probes.length > 0 ? probes.join('\n    UNION ALL ') : 'SELECT NULL::varchar, NULL::varchar, NULL::uuid WHERE false';

  const migrationSql = `-- Share lookup: find_shared_row(code), as the owner of the shareable product tables
CREATE OR REPLACE FUNCTION public.${findSharedRowFunctionName}(p_code varchar)
RETURNS TABLE (tenant_id varchar, entity_type varchar, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.tenant_id, s.entity_type, s.id FROM (
    ${body}
  ) AS s(tenant_id, entity_type, id)
  WHERE p_code ~ '^[0-9][a-z0-9]{${shareCodeLength - 1}}$';
$$;
--> statement-breakpoint
ALTER FUNCTION public.${findSharedRowFunctionName}(varchar) OWNER TO admin_role;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.${findSharedRowFunctionName}(varchar) FROM PUBLIC;`;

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
