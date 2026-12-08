import { z } from '@hono/zod-openapi';
import { and, eq, getColumns, isNull, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { type Access, appConfig, type ChannelEntityType, hierarchy, isChannel, recordFromKeys } from 'shared';
import type { ActorBinding } from '#/core/context';
import { bindingColumnOf } from '#/db/binding-columns';
import { publishedRowsPredicate } from '#/db/utils/published-predicate';
import { buildSubtreeCoverWhere } from '#/db/utils/subtree-cover';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { usersTable } from '#/modules/user/user-db';
import { type ChannelRow, readsWholeSubtree } from '#/permissions/reads-whole-subtree';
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

/** The stat product types whose rows the caller reads whole under the channel: the only ones a member stat counts. */
const readableStatTypes = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: ChannelRow) =>
  appConfig.memberStatProductTypes.filter((type) => readsWholeSubtree(access, type, channelType, channel));

/**
 * Select fragment for the members query: `counts: memberCountsSelect(...)`. Correlated scalar
 * subqueries per row; cost scales with page size and per-user content, not channel volume. Counted
 * per request in the viewed channel; the product subqueries read RLS-guarded tables, so the members
 * query runs under `tenantRead` when counts are requested. A type the caller does not read whole under
 * the channel is left out, and every channel type when the caller does not read all the people below it.
 */
export const memberCountsSelect = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: ChannelRow, organizationId: string) => {
  const channelId = channel.id;
  // Membership counts per descendant channel type, scoped by the viewed channel's ancestor column
  // on the membership rows themselves (populated by insertMemberships for every level).
  const scopeColumn = getColumns(membershipsTable)[appConfig.entityIdColumnKeys[channelType]].name;
  const descendantChannels = readsWholeSubtree(access, 'user', channelType, channel)
    ? hierarchy
        .getOrderedDescendants(channelType)
        .filter(isChannel)
        .filter((type) => readsWholeSubtree(access, type, channelType, channel))
    : [];
  const statTypes = readableStatTypes(access, channelType, channel);
  const membershipPairs = descendantChannels.map(
    (type) =>
      sql`${sql.raw(`'${type}'`)}, (SELECT count(*)::int FROM ${membershipsTable} mc
        WHERE mc.user_id = ${usersTable.id} AND mc.channel_type = ${sql.raw(`'${type}'`)}
          AND mc.${sql.raw(scopeColumn)} = ${channelId})`,
  );

  const productPairs = statTypes.map((type) => {
    const table = memberStatTable(type);
    const where = liveAuthoredWhere(type, channelType, channelId, organizationId);
    return sql`${sql.raw(`'${type}'`)}, (SELECT count(*)::int FROM ${table} WHERE ${where})`;
  });

  // Epoch ms of the member's latest live row per product type; null when never.
  const activityPairs = statTypes.map((type) => {
    const table = memberStatTable(type);
    const where = liveAuthoredWhere(type, channelType, channelId, organizationId);
    return sql`${sql.raw(`'${type}'`)}, (SELECT (extract(epoch from max(${activityStamp(table)})) * 1000)::bigint
      FROM ${table} WHERE ${where})`;
  });

  return {
    memberships: sql<Partial<Record<ChannelEntityType, number>>>`json_build_object(${sql.join(membershipPairs, sql`, `)})`,
    products: sql<Partial<Record<MemberStatProductType, number>>>`json_build_object(${sql.join(productPairs, sql`, `)})`,
    activity: sql<Partial<Record<MemberStatProductType, number | null>>>`json_build_object(${sql.join(activityPairs, sql`, `)})`,
  };
};

/**
 * ORDER BY expression for `orderBy=lastPostedAt`, over the first stat product type; the caller must
 * run under tenantRead (the product table is RLS-guarded). Never-posted coalesces to -infinity so
 * those members trail the recent posters under the default descending sort (plain DESC is NULLS
 * FIRST in Postgres). A caller who does not read the type whole under the channel gets no order.
 */
export const lastPostedAtOrder = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: ChannelRow, organizationId: string) => {
  const primary = appConfig.memberStatProductTypes[0];
  if (!primary || !readableStatTypes(access, channelType, channel).includes(primary)) return sql`'-infinity'`;
  const table = memberStatTable(primary);
  return sql`coalesce((SELECT max(${activityStamp(table)}) FROM ${table}
    WHERE ${liveAuthoredWhere(primary, channelType, channel.id, organizationId)}), '-infinity')`;
};

/** Response shape for `member.counts`. Every key is optional: one is present only for a type the caller reads whole under the viewed channel. */
export const memberCountsSchema = z.object({
  memberships: z.object(recordFromKeys(memberStatChannelTypes, () => z.number().optional())),
  products: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number().optional())),
  activity: z.object(recordFromKeys(appConfig.memberStatProductTypes, () => z.number().nullable().optional())),
});
