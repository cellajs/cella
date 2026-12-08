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

/** A product type with per-member stats in the members table (`include=counts` on GET /members). */
type MemberStatProductType = (typeof appConfig.memberStatProductTypes)[number];

/** Columns every stat product table carries (product columns); `publishedAt` marks draft-capable tables. */
type MemberStatTable = AnyPgTable & {
  createdBy: PgColumn;
  deletedAt: PgColumn;
  createdAt: PgColumn;
  publishedAt?: PgColumn;
};

const memberStatTable = (productType: MemberStatProductType): MemberStatTable =>
  entityTables[productType as keyof typeof entityTables] as MemberStatTable;

/** Channel types a member row can carry a membership count for (all sub-organization channels). */
const memberStatChannelTypes = hierarchy.getOrderedDescendants('organization').filter(isChannel);

/** Per stat product type, the rows the caller may list in the request's organization. */
export type MemberStatReads = Record<MemberStatProductType, SQL>;

/**
 * The list filter of each stat product type (`listedProductsWhere`): a member stat counts the rows the caller may
 * list, and none of a type it reads nothing of.
 * @throws AppError 500 on a route without `tenantGuard` and `orgGuard`.
 */
export const memberStatReads = (ctx: TenantOrgIdsContext & AccessContext): MemberStatReads =>
  recordFromKeys(appConfig.memberStatProductTypes, (type) => listedProductsWhere(ctx, getEntityTable(type)));

/** Rows a member gets credited for: live rows they created within the viewed scope, among those the caller may list. */
const liveAuthoredWhere = (productType: MemberStatProductType, channelType: ChannelEntityType, channelId: string, readable: SQL) => {
  const t = memberStatTable(productType);
  return and(
    eq(t.createdBy, usersTable.id),
    // Names the organization, which lets a `(created_by, organization_id)` index drive every scope
    readable,
    ...(channelType === 'organization' ? [] : [rowsBelowWhere(t, productType, channelId)]),
    isNull(t.deletedAt),
  );
};

const activityStamp = (t: MemberStatTable): PgColumn => t.publishedAt ?? t.createdAt;

/**
 * Select fragment for the members query: `counts: memberCountsSelect(...)`. Correlated scalar
 * subqueries per row; cost scales with page size and per-user content, not channel volume. Counted
 * per request in the viewed channel; the product subqueries read RLS-guarded tables, so the members
 * query runs under `tenantRead` when counts are requested. A product stat counts the member's rows the
 * caller may list (`reads`). A membership count takes no row filter: a channel type is left out unless
 * the caller reads every channel of it and all the people below the viewed channel.
 */
export const memberCountsSelect = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: ChannelRow, reads: MemberStatReads) => {
  const channelId = channel.id;
  // Membership counts per descendant channel type, scoped by the viewed channel's ancestor column
  // on the membership rows themselves (populated by insertMemberships for every level).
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
 * ORDER BY expression for `orderBy=lastPostedAt`, over the first stat product type; the caller must
 * run under tenantRead (the product table is RLS-guarded). Never-posted coalesces to -infinity so
 * those members trail the recent posters under the default descending sort (plain DESC is NULLS
 * FIRST in Postgres). It orders by the rows the caller may list (`reads`).
 */
export const lastPostedAtOrder = (channelType: ChannelEntityType, channelId: string, reads: MemberStatReads) => {
  const primary = appConfig.memberStatProductTypes[0];
  if (!primary) return sql`'-infinity'`;
  const table = memberStatTable(primary);
  return sql`coalesce((SELECT max(${activityStamp(table)}) FROM ${table}
    WHERE ${liveAuthoredWhere(primary, channelType, channelId, reads[primary])}), '-infinity')`;
};

/**
 * Response shape for `member.counts`. A product stat counts the member's rows the caller may list. A membership key is
 * present only for a channel type the caller reads whole under the viewed channel, with all its people.
 */
export const memberCountsSchema = z.object({
  memberships: z.object(recordFromKeys(memberStatChannelTypes, () => z.number().optional())),
  products: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number())),
  activity: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number().nullable())),
});
