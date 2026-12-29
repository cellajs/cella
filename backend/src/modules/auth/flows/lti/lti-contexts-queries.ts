// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, count, eq, exists, getColumns, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { hierarchy } from 'shared';
import type { DbContext, OrganizationIdContext } from '#/core/context';
import type { ActorId, UserId } from '#/db/utils/ids';
import { cappedTotal, resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import {
  type InsertLtiContextModel,
  type LtiContextModel,
  type LtiImportIssue,
  ltiContextMembershipsTable,
  ltiContextsTable,
} from '#/modules/auth/flows/lti/lti-contexts-db';
import { ltiContextRowSchema } from '#/modules/auth/flows/lti/lti-schema';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { identitiesTable } from '#/modules/user/identities-db';
import type { AccessContext } from '#/permissions/access';
import { type ChannelEntityTable, readableChannelsWhere } from '#/permissions/readable-rows';
import type { OrderDirection } from '#/schemas/common-schemas';
import { channelBaseSchema } from '#/schemas/entity-base';
import { getEntityTable } from '#/tables';
import { getIsoDate } from '#/utils/iso-date';
import { creationOrder } from '#/utils/order-column';
import { pick } from '#/utils/pick';

/** A platform's LTI context row in an organization, of any connection; undefined before a launch mapped the context. */
export const findLtiContext = async (
  ctx: DbContext,
  { organizationId, issuer, contextId }: Pick<LtiContextModel, 'organizationId' | 'issuer' | 'contextId'>,
) => {
  const rows = await ctx.var.db
    .select()
    .from(ltiContextsTable)
    .where(and(eq(ltiContextsTable.organizationId, organizationId), eq(ltiContextsTable.issuer, issuer), eq(ltiContextsTable.contextId, contextId)))
    .limit(1);
  return rows.at(0);
};

/** An LTI context row by its own id; undefined once its channel went. */
export const findLtiContextById = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select().from(ltiContextsTable).where(eq(ltiContextsTable.id, id)).limit(1);
  return rows.at(0);
};

/**
 * Records an LTI context; a recorded context keeps its channel, which the caller checks against `values.channelId`.
 * Only the connection that holds the row writes it, or a connection that takes it over once the holder is deleted.
 * @returns The row as stored; undefined, with the row unchanged, when another active connection holds it.
 */
export const upsertLtiContext = async (ctx: DbContext, { values, by }: { values: Omit<InsertLtiContextModel, 'createdBy'>; by: UserId }) => {
  const { connectionId, label, title } = values;
  const { connectionId: heldBy, membershipsUrl: heldAddress } = ltiContextsTable;
  const free = sql`${heldBy} IS NULL`;
  const rows = await ctx.var.db
    .insert(ltiContextsTable)
    .values({ ...values, createdBy: by })
    .onConflictDoUpdate({
      target: [ltiContextsTable.organizationId, ltiContextsTable.issuer, ltiContextsTable.contextId],
      set: {
        connectionId,
        membershipsUrl: sql`CASE WHEN ${free} THEN excluded.memberships_url ELSE coalesce(excluded.memberships_url, ${heldAddress}) END`,
        label,
        title,
        ...updateStamps(by),
      },
      setWhere: sql`${free} OR ${heldBy} = ${connectionId}`,
    })
    .returning();
  return rows.at(0);
};

/** A membership a launch or an import of an LTI context gave or found. */
export interface LtiContextMembership {
  id: string;
  /** True when this context made the membership. */
  given: boolean;
}

const membershipIdsOf = (ctx: DbContext, userId: string) =>
  ctx.var.db.select({ id: membershipsTable.id }).from(membershipsTable).where(eq(membershipsTable.userId, userId));

interface RecordLtiContextMembershipsOpts {
  contextId: string;
  userId: UserId;
  memberships: LtiContextMembership[];
  /** True for a member list import: every row of the context for the person becomes `listed`. */
  listed: boolean;
  by: ActorId;
}

/**
 * Records the memberships this context gives a person it provisions; a membership given another way stays unrecorded.
 * Runs under the person's identity lock.
 */
export const recordLtiContextMemberships = async (
  ctx: DbContext,
  { contextId, userId, memberships, listed, by }: RecordLtiContextMembershipsOpts,
) => {
  const rows = ltiContextMembershipsTable;
  const found = memberships.filter(({ given }) => !given).map(({ id }) => id);
  const recorded = found.length ? await ctx.var.db.selectDistinct({ id: rows.membershipId }).from(rows).where(inArray(rows.membershipId, found)) : [];
  const ids = [...memberships.filter(({ given }) => given).map(({ id }) => id), ...recorded.map(({ id }) => id)];
  if (!ids.length) return;
  // The application's clock, which the read that ends a row compares with.
  const at = getIsoDate();
  await ctx.var.db
    .insert(rows)
    .values(ids.map((id): typeof rows.$inferInsert => ({ contextId, membershipId: id, listed, createdAt: at, createdBy: by })))
    .onConflictDoUpdate({ target: [rows.contextId, rows.membershipId], set: updateStamps(by, at) });
  if (!listed) return;
  await ctx.var.db
    .update(rows)
    .set({ listed: true, ...updateStamps(by, at) })
    .where(and(eq(rows.contextId, contextId), eq(rows.listed, false), inArray(rows.membershipId, membershipIdsOf(ctx, userId))));
};

const provisionedAt = sql`coalesce(${ltiContextMembershipsTable.updatedAt}, ${ltiContextMembershipsTable.createdAt})`;

/** People a member list of the context held, not provisioned again since `before`, with their platform subject. */
export const findLtiContextPeopleBefore = async (
  ctx: DbContext,
  { context, before }: { context: Pick<LtiContextModel, 'id' | 'organizationId' | 'issuer'>; before: string },
): Promise<{ userId: UserId; subject: string }[]> =>
  ctx.var.db
    .selectDistinct({ userId: membershipsTable.userId, subject: identitiesTable.subject })
    .from(ltiContextMembershipsTable)
    .innerJoin(membershipsTable, eq(membershipsTable.id, ltiContextMembershipsTable.membershipId))
    .innerJoin(
      identitiesTable,
      and(
        eq(identitiesTable.userId, membershipsTable.userId),
        eq(identitiesTable.kind, 'lti'),
        eq(identitiesTable.organizationId, context.organizationId),
        eq(identitiesTable.provider, context.issuer),
      ),
    )
    .where(and(eq(ltiContextMembershipsTable.contextId, context.id), eq(ltiContextMembershipsTable.listed, true), sql`${provisionedAt} < ${before}`));

/**
 * Deletes the context's rows of listed memberships, not provisioned since `before`, that another context also gave.
 * Runs under the person's identity lock.
 * @returns The memberships only this context gave; their rows stay and go with the membership.
 */
export const releaseLtiContextMemberships = async (
  ctx: DbContext,
  { contextId, userId, before }: { contextId: string; userId: string; before: string },
) => {
  const rows = ltiContextMembershipsTable;
  const others = alias(ltiContextMembershipsTable, 'others');
  const otherContext = ctx.var.db
    .select({ id: others.contextId })
    .from(others)
    .where(and(eq(others.membershipId, rows.membershipId), ne(others.contextId, contextId)));
  const held = await ctx.var.db
    .select({
      id: membershipsTable.id,
      channelType: membershipsTable.channelType,
      role: membershipsTable.role,
      shared: sql<boolean>`${exists(otherContext)}`,
    })
    .from(rows)
    .innerJoin(membershipsTable, eq(membershipsTable.id, rows.membershipId))
    .where(and(eq(rows.contextId, contextId), eq(membershipsTable.userId, userId), eq(rows.listed, true), sql`${provisionedAt} < ${before}`));
  const shared = held.filter(({ shared }) => shared).map(({ id }) => id);
  if (shared.length) await ctx.var.db.delete(rows).where(and(eq(rows.contextId, contextId), inArray(rows.membershipId, shared)));
  return held.filter(({ shared }) => !shared).map(({ id, channelType, role }) => ({ id, channelType, role }));
};

interface RecordLtiImportOpts {
  id: string;
  foundCount: number;
  issue: LtiImportIssue | null;
  /** The connection's service account, which the import writes as. */
  by: ActorId;
}

/** These rejections clear the member list URL until a launch provides it again. */
const addressDroppingIssues = new Set<LtiImportIssue | null>(['scope_not_granted', 'members_rejected']);

/** Records a context's member import: when it ran, how many people it read and why it stopped short. */
export const recordLtiImport = async (ctx: DbContext, { id, foundCount, issue, by }: RecordLtiImportOpts) => {
  const at = getIsoDate();
  await ctx.var.db
    .update(ltiContextsTable)
    .set({
      importRanAt: at,
      importFoundCount: foundCount,
      importIssue: issue,
      ...(addressDroppingIssues.has(issue) && { membershipsUrl: null }),
      ...updateStamps(by, at),
    })
    .where(eq(ltiContextsTable.id, id));
};

/** Per connection of the organization that launched one: its contexts, those with an import issue, and the issue of its last import. */
export const countLtiContexts = async (ctx: DbContext, { organizationId }: { organizationId: string }) =>
  ctx.var.db
    .select({
      connectionId: ltiContextsTable.connectionId,
      count: count(),
      issueCount: count(ltiContextsTable.importIssue),
      lastIssue: sql<LtiImportIssue | null>`(array_agg(${ltiContextsTable.importIssue} ORDER BY ${ltiContextsTable.importRanAt} DESC NULLS LAST))[1]`,
    })
    .from(ltiContextsTable)
    .where(and(eq(ltiContextsTable.organizationId, organizationId), isNotNull(ltiContextsTable.connectionId)))
    .groupBy(ltiContextsTable.connectionId);

interface FindOrganizationLtiContextsOpts {
  organizationId: string;
  /** One connection's contexts; every connection's when omitted. */
  connectionId?: string;
  /** The contexts mapped to one channel; every channel's when omitted. */
  channelId?: string;
  /** Only contexts whose last member import has an `importIssue`. */
  hasImportIssue: boolean;
  /** Order by when a launch first recorded the context. */
  direction: OrderDirection;
  offset: number;
  limit: number;
}

/** A page of the organization's LTI contexts and total, without contexts whose channel the caller cannot read. */
export async function findOrganizationLtiContexts(
  ctx: DbContext & OrganizationIdContext & AccessContext,
  { organizationId, connectionId, channelId, hasImportIssue, direction, offset, limit }: FindOrganizationLtiContextsOpts,
) {
  const mappedWhere = and(
    eq(ltiContextsTable.organizationId, organizationId),
    connectionId ? eq(ltiContextsTable.connectionId, connectionId) : undefined,
    channelId ? eq(ltiContextsTable.channelId, channelId) : undefined,
    hasImportIssue ? isNotNull(ltiContextsTable.importIssue) : undefined,
  );
  const mapped = await ctx.var.db
    .selectDistinct({ channelType: ltiContextsTable.channelType, channelId: ltiContextsTable.channelId })
    .from(ltiContextsTable)
    .where(mappedWhere);

  const channels = await Promise.all(
    hierarchy.channelTypes.map(async (channelType) => {
      const ids = mapped.flatMap((row) => (row.channelType === channelType ? [row.channelId] : []));
      if (!ids.length) return [];
      const table: ChannelEntityTable = getEntityTable(channelType);
      const readable: z.infer<typeof channelBaseSchema>[] = await ctx.var.db
        .select(servedColumns(table))
        .from(table)
        .where(and(readableChannelsWhere(ctx, table), inArray(table.id, ids)));
      return readable.map((channel) => pick(channel, channelBaseSchema.keyof().options));
    }),
  );
  const byId = new Map(channels.flat().map((channel) => [channel.id, channel]));
  if (!byId.size) return { items: [], total: 0 };

  const where = and(mappedWhere, inArray(ltiContextsTable.channelId, [...byId.keys()]));
  const itemsQuery = ctx.var.db
    .select({ ...pick(getColumns(ltiContextsTable), ltiContextRowSchema.keyof().options), mappedTo: ltiContextsTable.channelId })
    .from(ltiContextsTable)
    .where(where)
    .orderBy(...creationOrder(ltiContextsTable, direction))
    .limit(limit)
    .offset(offset);
  const { items: contexts, total } = await resolveListTotal(
    itemsQuery,
    cappedTotal(ctx.var.db, ctx.var.db.select({ id: ltiContextsTable.id }).from(ltiContextsTable).where(where)),
    { limit, offset },
  );
  const items = contexts.flatMap(({ mappedTo, ...context }) => {
    const channel = byId.get(mappedTo);
    return channel ? [{ ...context, channel }] : [];
  });
  return { items, total };
}
