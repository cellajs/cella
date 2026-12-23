// review:unreviewed

import { count, sql } from 'drizzle-orm';
import type { ChannelEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { memberTotalKey } from '#/modules/entities/counter-keys';
import { organizationColumnOf } from '#/modules/entities/entities-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { countedTenantKinds } from '#/modules/tenants/tenant-restrictions';
import { tenantKindWhere } from '#/modules/tenants/tenants-queries';
import { hasProvenEmail } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';
import { getEntityTable } from '#/tables';

/** Counts the channel type's rows in tenants of a counted kind (`appConfig.tenantKinds`). */
export const countChannelRows = async (ctx: DbContext, { entityType }: { entityType: ChannelEntityType }) => {
  const table = getEntityTable(entityType);
  const [{ total }] = await ctx.var.db
    .select({ total: count() })
    .from(table)
    .where(tenantKindWhere(organizationColumnOf(entityType), countedTenantKinds()));
  return total;
};

/** Counts the accounts behind the public user count; a demo's or a sample's account has no proven address. */
export const countPublicUsers = async (ctx: DbContext) => {
  const memberOf = sql`SELECT 1 FROM ${membershipsTable} WHERE ${membershipsTable.userId} = ${usersTable.id}`;
  const [{ total }] = await ctx.var.db
    .select({ total: count() })
    .from(usersTable)
    .where(
      sql`${hasProvenEmail(usersTable.id)} AND (NOT EXISTS (${memberOf}) OR EXISTS (${memberOf} AND ${tenantKindWhere(membershipsTable.organizationId, countedTenantKinds())}))`,
    );
  return total;
};

/**
 * The organizations in tenants of a counted kind with their channel counters, the most members first (`m:c:total`).
 * @returns At most `limit` rows; an organization CDC has written no counters for has empty counts.
 */
export const listCountedOrganizations = async (
  ctx: DbContext,
  { limit }: { limit: number },
): Promise<{ id: string; name: string; counts: Record<string, number> }[]> =>
  ctx.var.db
    .select({
      id: organizationsTable.id,
      name: organizationsTable.name,
      counts: sql<Record<string, number>>`COALESCE(${channelCountersTable.counts}, '{}'::jsonb)`,
    })
    .from(organizationsTable)
    .leftJoin(channelCountersTable, sql`${channelCountersTable.channelKey} = ${organizationsTable.id}::text`)
    .where(tenantKindWhere(organizationsTable.id, countedTenantKinds()))
    .orderBy(sql`COALESCE((${channelCountersTable.counts} ->> ${memberTotalKey})::bigint, 0) DESC`, organizationsTable.id)
    .limit(limit);

/**
 * Sums counter keys over the organizations in tenants of a counted kind, listed or not.
 * @returns The sum of each key some organization holds; a key none holds is absent.
 */
export const sumCountedOrganizationCounters = async (ctx: DbContext, keys: string[]) => {
  const { rows } = await ctx.var.db.execute<{ key: string; total: string }>(sql`
    SELECT entry.key, SUM(entry.value::bigint)::text AS total
    FROM ${organizationsTable}
    JOIN ${channelCountersTable} ON ${channelCountersTable.channelKey} = ${organizationsTable.id}::text
    CROSS JOIN LATERAL jsonb_each_text(${channelCountersTable.counts}) AS entry(key, value)
    WHERE ${tenantKindWhere(organizationsTable.id, countedTenantKinds())} AND entry.key IN ${keys}
    GROUP BY entry.key`);
  return new Map(rows.map(({ key, total }) => [key, Number(total)]));
};
