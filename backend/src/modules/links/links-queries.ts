import { eq } from 'drizzle-orm';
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
