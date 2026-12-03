import { z } from '@hono/zod-openapi';
import { and, eq, getColumns, isNull, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, type ChannelEntityType, hierarchy, isChannel, recordFromKeys } from 'shared';
import { bindingColumnOf } from '#/db/binding-columns';
import { publishedRowsPredicate } from '#/db/utils/published-predicate';
import { buildSubtreeCoverWhere } from '#/db/utils/subtree-cover';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { usersTable } from '#/modules/user/user-db';
import { entityTables } from '#/tables';

/** A product type with per-member stats in the members table (`include=counts` on GET /members). */
type MemberStatProductType = (typeof appConfig.memberStatProductTypes)[number];

/** Columns every stat product table carries (product columns); `publishedAt` marks draft-capable tables. */
type MemberStatTable = AnyPgTable & {
  createdBy: PgColumn;
  organizationId: PgColumn;
  deletedAt: PgColumn;
  createdAt: PgColumn;
  publishedAt?: PgColumn;
};

const memberStatTable = (productType: MemberStatProductType): MemberStatTable =>
  entityTables[productType as keyof typeof entityTables] as MemberStatTable;

/** Channel types a member row can carry a membership count for (all sub-organization channels). */
const memberStatChannelTypes = hierarchy.getOrderedDescendants('organization').filter(isChannel);

/** Rows a member gets credited for: live, published rows they created within the viewed scope, bound to no host. */
const liveAuthoredWhere = (productType: MemberStatProductType, channelType: ChannelEntityType, channelId: string, organizationId: string) => {
  const t = memberStatTable(productType);
  const bindingColumn = bindingColumnOf(t);
  const scope: (SQL | undefined)[] = [
    eq(t.createdBy, usersTable.id),
    // Org clamp is redundant for sub-channel scopes but lets a `(created_by, organization_id)` index drive every scope
    eq(t.organizationId, organizationId),
    ...(channelType === 'organization' ? [] : [buildSubtreeCoverWhere(t, productType, channelId)]),
    isNull(t.deletedAt),
    // Drafts stay invisible to other members; a no-op for tables without `publishedAt`.
    publishedRowsPredicate(t),
    // A bound row reads where its host reads: counted here, every reader of the people would learn it exists.
    bindingColumn && isNull(bindingColumn),
  ];
  return and(...scope);
};

const activityStamp = (t: MemberStatTable): PgColumn => t.publishedAt ?? t.createdAt;

/**
 * Select fragment for the members query: `counts: memberCountsSelect(...)`. Correlated scalar
 * subqueries per row; cost scales with page size and per-user content, not channel volume. Counted
 * per request in the viewed channel; the product subqueries read RLS-guarded tables, so the members
 * query runs under `tenantRead` when counts are requested.
 */
export const memberCountsSelect = (channelType: ChannelEntityType, channelId: string, organizationId: string) => {
  // Membership counts per descendant channel type, scoped by the viewed channel's ancestor column
  // on the membership rows themselves (populated by insertMemberships for every level).
  const scopeColumn = getColumns(membershipsTable)[appConfig.entityIdColumnKeys[channelType]].name;
  const descendantChannels = hierarchy.getOrderedDescendants(channelType).filter(isChannel);
  const membershipPairs = descendantChannels.map(
    (type) =>
      sql`${sql.raw(`'${type}'`)}, (SELECT count(*)::int FROM ${membershipsTable} mc
        WHERE mc.user_id = ${usersTable.id} AND mc.channel_type = ${sql.raw(`'${type}'`)}
          AND mc.${sql.raw(scopeColumn)} = ${channelId})`,
  );

  const productPairs = appConfig.memberStatProductTypes.map((type) => {
    const table = memberStatTable(type);
    const where = liveAuthoredWhere(type, channelType, channelId, organizationId);
    return sql`${sql.raw(`'${type}'`)}, (SELECT count(*)::int FROM ${table} WHERE ${where})`;
  });

  // Epoch ms of the member's latest live row per product type; null when never.
  const activityPairs = appConfig.memberStatProductTypes.map((type) => {
    const table = memberStatTable(type);
    const where = liveAuthoredWhere(type, channelType, channelId, organizationId);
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
 * FIRST in Postgres).
 */
export const lastPostedAtOrder = (channelType: ChannelEntityType, channelId: string, organizationId: string) => {
  const primary = appConfig.memberStatProductTypes[0];
  if (!primary) return sql`'-infinity'`;
  const table = memberStatTable(primary);
  return sql`coalesce((SELECT max(${activityStamp(table)}) FROM ${table}
    WHERE ${liveAuthoredWhere(primary, channelType, channelId, organizationId)}), '-infinity')`;
};

/** Response shape for `member.counts`; membership keys are scoped to the viewed channel, so all optional. */
export const memberCountsSchema = z.object({
  memberships: z.object(recordFromKeys(memberStatChannelTypes, () => z.number().optional())),
  products: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number())),
  activity: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number().nullable())),
});
