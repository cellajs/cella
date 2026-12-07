import { eq, sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import type { LinkedChannel } from '#/lib/module';
import { channelCodesTable } from '#/modules/links/links-db';

/** The channel a code names, in any tenant: its preview reads under `publicTenantRead` of the tenant it names. */
export const findChannelByCode = async (ctx: DbContext, code: string): Promise<LinkedChannel | undefined> => {
  const [channel] = await ctx.var.db
    .select({
      code: channelCodesTable.code,
      tenantId: channelCodesTable.tenantId,
      channelType: channelCodesTable.channelType,
      channelId: channelCodesTable.channelId,
    })
    .from(channelCodesTable)
    .where(eq(channelCodesTable.code, code))
    .limit(1);
  return channel;
};

/**
 * The tenant, type and id of the row a share code opens, in any tenant: the one read across tenants, through
 * `find_shared_row`. It names the row and opens nothing: the read under its tenant decides.
 */
export const findSharedRow = async (ctx: DbContext, code: string) => {
  const { rows } = await ctx.var.db.execute<{ tenant_id: string; entity_type: string; id: string }>(
    sql`SELECT tenant_id, entity_type, id FROM public.find_shared_row(${code})`,
  );
  const [row] = rows;
  const entityType = row && appConfig.productEntityTypes.find((type) => type === row.entity_type);
  return entityType && { tenantId: row.tenant_id, entityType, id: row.id };
};
