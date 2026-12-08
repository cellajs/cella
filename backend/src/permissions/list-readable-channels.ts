import { type AnyColumn, and, asc, eq, getColumns, inArray, or, type SQL, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import {
  type Access,
  hierarchy as appHierarchy,
  buildSubjectFromEntity,
  type ChannelEntityType,
  checkAccessBatch,
  type EntityHierarchy,
  entityIdColumnKey,
} from 'shared';
import type { DbContext, ScopeContext } from '#/core/context';
import { servedColumns } from '#/db/utils/served-columns';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { type ChannelScopeGrant, draftChannelVisibleTo } from '#/permissions/channel-collection-scope';
import { recordListRead } from '#/permissions/list-read-check';
import { type EntityModel, getEntityTable } from '#/tables';

/**
 * The rows of `channelType` the engine may let `access` read: a channel it holds a membership in, or one below such a
 * channel. The engine reads a grant only from such a membership, and this filter reads no matrix and no role: it holds
 * every row the engine admits. A system admin's holds every row; a visitor's none, as no channel row carries a share.
 * @param columns - The listed table's columns: `id` and the id column of each channel above the type.
 * @returns undefined where every row is a candidate.
 */
export const channelCandidatesWhere = (
  access: Access<ChannelScopeGrant>,
  channelType: string,
  columns: Record<string, AnyColumn>,
  hierarchy: EntityHierarchy = appHierarchy,
): SQL | undefined => {
  if ('visitor' in access) return sql`false`;
  if (access.isSystemAdmin) return undefined;
  const branches = [channelType, ...hierarchy.getOrderedAncestors(channelType)].flatMap((level) => {
    const column = level === channelType ? columns.id : columns[entityIdColumnKey(level)];
    const ids = new Set(access.memberships.filter((membership) => membership.channelType === level).map(({ channelId }) => channelId));
    return column && ids.size ? [inArray(column, [...ids])] : [];
  });
  return or(...branches) ?? sql`false`;
};

/**
 * Every row of `channelType` the caller reads, in `orderBy` order and then by id: of the candidate rows
 * (`channelCandidatesWhere`) in the request's tenant that `candidateWhere` keeps, those the engine lets the caller read
 * and whose draft shows to them, which is the decision `getValidChannel` makes for one row. `candidateWhere` only
 * narrows (a search, a parent, another user's memberships): a row the engine refuses never reaches a page or a total.
 * A list pages the result with `windowOf`.
 * @param includeArchived - Lists archived channels too; without it a list holds live ones alone.
 */
export const listReadableChannels = async <T extends ChannelEntityType>(
  ctx: DbContext & ScopeContext & AccessContext,
  channelType: T,
  candidateWhere?: SQL,
  { orderBy = [], includeArchived = false }: { orderBy?: SQL[]; includeArchived?: boolean } = {},
): Promise<Array<EntityModel<T>>> => {
  const access = accessFrom(ctx);
  const table: PgTable = getEntityTable(channelType);
  const columns = getColumns(table);
  const { tenantId } = ctx.var;
  recordListRead(channelType);

  const rows = await ctx.var.db
    .select(servedColumns(table))
    // biome-ignore lint/suspicious/noExplicitAny: Drizzle .from() rejects generic table types (https://github.com/drizzle-team/drizzle-orm/issues/4367)
    .from(table as any)
    .where(
      and(
        channelCandidatesWhere(access, channelType, columns),
        // A list across tenants has no tenant of its own; a route inside one reads only its rows, as `getValidChannel` does.
        tenantId ? eq(columns.tenantId, tenantId) : undefined,
        includeArchived ? undefined : eq(columns.archived, false),
        candidateWhere,
      ),
    )
    .orderBy(...orderBy, asc(columns.id));

  const channels = rows as Array<EntityModel<T>>;
  const reads = checkAccessBatch(
    access,
    'read',
    channels.map((channel) => buildSubjectFromEntity(channelType, channel)),
  );
  return channels.filter((channel) => reads.get(channel.id)?.allowed === true && draftChannelVisibleTo(channelType, channel, access));
};
