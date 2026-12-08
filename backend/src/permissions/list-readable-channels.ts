import { type AnyColumn, and, asc, eq, getColumns, inArray, or, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  type Access,
  hierarchy as appHierarchy,
  buildSubjectFromEntity,
  type ChannelEntityType,
  type ChannelIdColumns,
  checkAccessBatch,
  type EntityHierarchy,
  entityIdColumnKey,
} from 'shared';
import type { DbContext, ScopeContext } from '#/core/context';
import { servedColumns } from '#/db/utils/served-columns';
import { type AccessContext, accessFrom } from '#/permissions/access';
import type { ChannelScopeGrant } from '#/permissions/channel-collection-scope';
import { recordListRead } from '#/permissions/list-read-check';
import { type EntityModel, getEntityTable } from '#/tables';
import type { PageWindow } from '#/utils/list-page';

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

/** A candidate row as the engine reads it: the columns of `subjectColumns`. */
type SubjectRow = { id: string; createdBy: string | null } & Partial<ChannelIdColumns> & Record<string, unknown>;

/**
 * The columns the engine reads of a row of `channelType`: the ancestor ids its grants come through, `createdBy` for
 * `own`, `publishedAt` for the draft rule where the type declares drafts, and `archived` for the archive veto.
 */
const subjectColumns = (channelType: string, columns: Record<string, PgColumn>) => {
  const ancestorKeys = appHierarchy
    .getOrderedAncestors(channelType)
    .map(entityIdColumnKey)
    .filter((key) => key in columns);
  return {
    id: columns.id,
    createdBy: columns.createdBy,
    archived: columns.archived,
    ...(appHierarchy.canDraft(channelType) && { publishedAt: columns.publishedAt }),
    ...Object.fromEntries(ancestorKeys.map((key) => [key, columns[key]])),
  };
};

/**
 * A page of the rows of `channelType` the caller reads, in `orderBy` order and then by id, and how many it reads in all:
 * of the candidate rows (`channelCandidatesWhere`) in the request's tenant that `candidateWhere` keeps, those the engine
 * lets the caller read, its draft rule included, which is the decision `getValidChannel` makes for one row.
 * `candidateWhere` only narrows (a search, a parent, another user's memberships): a row the engine refuses never reaches
 * a page or a total. The engine decides on the candidates' `subjectColumns`, and only the page's rows are read whole.
 * A system admin's list across tenants holds organizations of deleted, suspended and expired tenants, which a single
 * read through `tenantGuard` refuses.
 * @param includeArchived - Lists archived channels too; without it a list holds live ones alone.
 */
export const listReadableChannels = async <T extends ChannelEntityType>(
  ctx: DbContext & ScopeContext & AccessContext,
  channelType: T,
  candidateWhere: SQL | undefined,
  { orderBy = [], includeArchived = false, offset, limit }: { orderBy?: SQL[]; includeArchived?: boolean } & PageWindow,
): Promise<{ items: Array<EntityModel<T>>; total: number }> => {
  const access = accessFrom(ctx);
  const table: PgTable = getEntityTable(channelType);
  const columns = getColumns(table);
  const { tenantId } = ctx.var;
  recordListRead(channelType);

  const candidates = (await ctx.var.db
    .select(subjectColumns(channelType, columns))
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
    .orderBy(...orderBy, asc(columns.id))) as SubjectRow[];

  const reads = checkAccessBatch(
    access,
    'read',
    candidates.map((row) => buildSubjectFromEntity(channelType, row)),
  );
  const readIds = candidates.flatMap(({ id }) => (reads.get(id)?.allowed === true ? [id] : []));
  const pageIds = readIds.slice(offset, offset + limit);
  if (!pageIds.length) return { items: [], total: readIds.length };

  const rows = (await ctx.var.db
    .select(servedColumns(table))
    // biome-ignore lint/suspicious/noExplicitAny: Drizzle .from() rejects generic table types (https://github.com/drizzle-team/drizzle-orm/issues/4367)
    .from(table as any)
    .where(inArray(columns.id, pageIds))) as Array<EntityModel<T>>;
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { items: pageIds.flatMap((id) => byId.get(id) ?? []), total: readIds.length };
};
