import { z } from '@hono/zod-openapi';
import { and, eq, getColumns, isNull, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import {
  type Access,
  appConfig,
  type ChannelEntityType,
  type EntityType,
  hierarchy,
  isChannel,
  readGrants,
  readsWholeChannel,
  recordFromKeys,
} from 'shared';
import type { ActorBinding, TenantOrgIdsContext } from '#/core/context';
import { rowsBelowWhere } from '#/db/utils/rows-below';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { usersTable } from '#/modules/user/user-db';
import type { AccessContext } from '#/permissions/access';
import { type ChannelRow, channelIdsAt } from '#/permissions/read-grants';
import { listedProductsWhere } from '#/permissions/readable-rows';
import { entityTables, getEntityTable } from '#/tables';

type MemberStatProductType = (typeof appConfig.memberStatProductTypes)[number];

/** Columns every stat product table carries; only a table with drafts has `publishedAt`. */
type MemberStatTable = AnyPgTable & {
  createdBy: PgColumn;
  deletedAt: PgColumn;
  createdAt: PgColumn;
  publishedAt?: PgColumn;
};

const memberStatTable = (productType: MemberStatProductType): MemberStatTable =>
  entityTables[productType as keyof typeof entityTables] as MemberStatTable;

const memberStatChannelTypes = hierarchy.getOrderedDescendants('organization').filter(isChannel);

/** Per stat product type, the rows the caller may list in the request's organization. */
export type MemberStatReads = Record<MemberStatProductType, SQL>;

/**
 * List filters per stat product type: a member stat counts only rows the caller may list.
 * @throws AppError 500 on a route without `tenantGuard` and `orgGuard`.
 */
export const memberStatReads = (ctx: TenantOrgIdsContext & AccessContext): MemberStatReads =>
  recordFromKeys(appConfig.memberStatProductTypes, (type) => listedProductsWhere(ctx, getEntityTable(type)));

const liveAuthoredWhere = (productType: MemberStatProductType, channelType: ChannelEntityType, channelId: string, readable: SQL) => {
  const t = memberStatTable(productType);
  return and(
    eq(t.createdBy, usersTable.id),
    // Names the organization: a `(created_by, organization_id)` index serves the count at every channel level.
    readable,
    ...(channelType === 'organization' ? [] : [rowsBelowWhere(t, productType, channelId)]),
    isNull(t.deletedAt),
  );
};

const activityStamp = (t: MemberStatTable): PgColumn => t.publishedAt ?? t.createdAt;

/**
 * Select fragment, to run under `tenantRead`; a product stat counts only rows the caller may list (`reads`).
 * A membership count shows only if the caller reads all channels of its type and every person below the viewed channel.
 */
export const memberCountsSelect = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: ChannelRow, reads: MemberStatReads) => {
  const channelId = channel.id;
  // Membership rows carry the viewed channel's id column: `insertMemberships` fills it at every level.
  const scopeColumn = getColumns(membershipsTable)[appConfig.entityIdColumnKeys[channelType]].name;
  const idAt = channelIdsAt(channelType, channel);
  const readsWhole = (type: EntityType) => readsWholeChannel(readGrants(access, type, idAt.organization), idAt);
  const descendantChannels = readsWhole('user') ? hierarchy.getOrderedDescendants(channelType).filter(isChannel).filter(readsWhole) : [];
  const membershipPairs = descendantChannels.map(
    (type) =>
      sql`${sql.raw(`'${type}'`)}, (SELECT count(*)::int FROM ${membershipsTable} mc
        WHERE mc.user_id = ${usersTable.id} AND mc.channel_type = ${sql.raw(`'${type}'`)}
          AND mc.${sql.raw(scopeColumn)} = ${channelId})`,
  );

  const productPairs = appConfig.memberStatProductTypes.map((type) => {
    const table = memberStatTable(type);
    const where = liveAuthoredWhere(type, channelType, channelId, reads[type]);
    return sql`${sql.raw(`'${type}'`)}, (SELECT count(*)::int FROM ${table} WHERE ${where})`;
  });

  // Epoch ms of the member's latest live row per product type; null when never.
  const activityPairs = appConfig.memberStatProductTypes.map((type) => {
    const table = memberStatTable(type);
    const where = liveAuthoredWhere(type, channelType, channelId, reads[type]);
    return sql`${sql.raw(`'${type}'`)}, (SELECT (extract(epoch from max(${activityStamp(table)})) * 1000)::bigint
      FROM ${table} WHERE ${where})`;
  });

  return {
    memberships: sql<Partial<Record<ChannelEntityType, number>>>`json_build_object(${sql.join(membershipPairs, sql`, `)})`,
    products: sql<Record<MemberStatProductType, number>>`json_build_object(${sql.join(productPairs, sql`, `)})`,
    activity: sql<Record<MemberStatProductType, number | null>>`json_build_object(${sql.join(activityPairs, sql`, `)})`,
  };
};

/**
 * ORDER BY for `orderBy=lastPostedAt` over the rows the caller may list (`reads`), to run under `tenantRead`.
 * A member who never posted sorts as -infinity, last under the default DESC: a plain DESC puts NULLS FIRST in Postgres.
 */
export const lastPostedAtOrder = (channelType: ChannelEntityType, channelId: string, reads: MemberStatReads) => {
  const primary = appConfig.memberStatProductTypes[0];
  if (!primary) return sql`'-infinity'`;
  const table = memberStatTable(primary);
  return sql`coalesce((SELECT max(${activityStamp(table)}) FROM ${table}
    WHERE ${liveAuthoredWhere(primary, channelType, channelId, reads[primary])}), '-infinity')`;
};

/** Response shape of `member.counts`; a membership key is absent unless the caller reads that channel type whole. */
export const memberCountsSchema = z.object({
  memberships: z.object(recordFromKeys(memberStatChannelTypes, () => z.number().optional())),
  products: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number())),
  activity: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number().nullable())),
});
