// review:unreviewed

import { sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';

/**
 * The organization and type of the shared rows that hold a link code: the one read across tenants, through `find_shared_row`.
 * One as a rule, and more only where two tables drew the same code. It opens nothing: only the read under that tenant decides access.
 */
export const findSharedRows = async (ctx: DbContext, code: string) => {
  const { rows } = await ctx.var.db.execute<{ organization_id: string; entity_type: string }>(
    sql`SELECT organization_id, entity_type FROM public.find_shared_row(${code})`,
  );
  return rows.flatMap((row) => {
    const entityType = appConfig.productEntityTypes.find((type) => type === row.entity_type);
    return entityType ? [{ organizationId: row.organization_id, entityType }] : [];
  });
};

/**
 * The rows that hold a link code, through `find_linked_row`: one as a rule, and more only where two tables drew the same code.
 * It opens nothing: the caller's read under each row's tenant decides.
 */
export const findLinkedRows = async (ctx: DbContext, code: string) => {
  const { rows } = await ctx.var.db.execute<{ organization_id: string; entity_type: string; id: string }>(
    sql`SELECT organization_id, entity_type, id FROM public.find_linked_row(${code})`,
  );
  return rows.flatMap((row) => {
    const entityType = appConfig.productEntityTypes.find((type) => type === row.entity_type);
    return entityType ? [{ organizationId: row.organization_id, entityType, id: row.id }] : [];
  });
};
