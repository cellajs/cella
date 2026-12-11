// review status:unreviewed

import { sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';

/**
 * The tenant and type of a share code's row: the one read across tenants, through `find_shared_row`.
 * It opens nothing: only the read under that tenant decides access.
 */
export const findSharedRow = async (ctx: DbContext, code: string) => {
  const { rows } = await ctx.var.db.execute<{ tenant_id: string; entity_type: string }>(
    sql`SELECT tenant_id, entity_type FROM public.find_shared_row(${code})`,
  );
  const [row] = rows;
  const entityType = row && appConfig.productEntityTypes.find((type) => type === row.entity_type);
  return entityType && { tenantId: row.tenant_id, entityType };
};
