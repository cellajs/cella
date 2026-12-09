import { count, sql } from 'drizzle-orm';
import type { ChannelEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { countedTenantKinds } from '#/modules/tenants/tenant-restrictions';
import { tenantKindWhere } from '#/modules/tenants/tenants-queries';
import { hasProvenEmail } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';
import { getEntityTable } from '#/tables';

/** Counts the channel type's rows in tenants of a counted kind (`appConfig.tenantKinds`). */
export const countChannelRows = async (ctx: DbContext, { entityType }: { entityType: ChannelEntityType }) => {
  const table = getEntityTable(entityType);
  const [{ total }] = await ctx.var.db.select({ total: count() }).from(table).where(tenantKindWhere(table.tenantId, countedTenantKinds()));
  return total;
};

/** Counts the accounts behind the public user count; a demo's or a sample's account has no proven address. */
export const countPublicUsers = async (ctx: DbContext) => {
  const memberOf = sql`SELECT 1 FROM ${membershipsTable} WHERE ${membershipsTable.userId} = ${usersTable.id}`;
  const [{ total }] = await ctx.var.db
    .select({ total: count() })
    .from(usersTable)
    .where(
      sql`${hasProvenEmail(usersTable.id)} AND (NOT EXISTS (${memberOf}) OR EXISTS (${memberOf} AND ${tenantKindWhere(membershipsTable.tenantId, countedTenantKinds())}))`,
    );
  return total;
};
