// review status:unreviewed

import { and, count, eq, exists, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import type { DbContext, TenantOrgIdsContext } from '#/core/context';
import type { ActorId, UserId } from '#/db/utils/ids';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { servedColumns } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import {
  type InsertLtiContextModel,
  type LtiContextModel,
  type LtiImportIssue,
  ltiContextMembershipsTable,
  ltiContextsTable,
} from '#/modules/auth/flows/lti/lti-contexts-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { identitiesTable } from '#/modules/user/identities-db';
import type { AccessContext } from '#/permissions/access';
import { readableChannelsWhere } from '#/permissions/readable-rows';
import type { OrderDirection } from '#/schemas/common-schemas';
import { channelBaseSchema } from '#/schemas/entity-base';
import { type EntityModel, getEntityTable } from '#/tables';
import { getIsoDate } from '#/utils/iso-date';
import { getOrderColumns } from '#/utils/order-column';
import { pick } from '#/utils/pick';

interface LtiContextKey {
  tenantId: string;
  issuer: string;
  contextId: string;
}

/** A platform's LTI context row in a tenant, of any connection; undefined before a launch mapped the context. */
export const findLtiContext = async (ctx: DbContext, { tenantId, issuer, contextId }: LtiContextKey) => {
  const rows = await ctx.var.db
    .select()
    .from(ltiContextsTable)
    .where(and(eq(ltiContextsTable.tenantId, tenantId), eq(ltiContextsTable.issuer, issuer), eq(ltiContextsTable.contextId, contextId)))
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
 * @returns The row as stored; undefined, with the row unchanged, when another live connection holds it.
 */
export const upsertLtiContext = async (ctx: DbContext, { values, by }: { values: Omit<InsertLtiContextModel, 'createdBy'>; by: UserId }) => {
  const { connectionId, label, title } = values;
  const { connectionId: heldBy, membershipsUrl: heldAddress } = ltiContextsTable;
  const free = sql`${heldBy} IS NULL`;
  const rows = await ctx.var.db
    .insert(ltiContextsTable)
    .values({ ...values, createdBy: by })
    .onConflictDoUpdate({
      target: [ltiContextsTable.tenantId, ltiContextsTable.issuer, ltiContextsTable.contextId],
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
  /** True when this context made the membership, or took over a membership that another one brought along. */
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
 * Records the memberships this context gives a person it admits; a membership given another way stays unrecorded.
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

const admittedAt = sql`coalesce(${ltiContextMembershipsTable.updatedAt}, ${ltiContextMembershipsTable.createdAt})`;

/** People a member list of the context held, not admitted again since `before`, with their platform subject. */
export const findLtiContextPeopleBefore = (
  ctx: DbContext,
  { context, before }: { context: Pick<LtiContextModel, 'id' | 'tenantId' | 'issuer'>; before: string },
) =>
  ctx.var.db
    .selectDistinct({ userId: membershipsTable.userId, subject: identitiesTable.subject })
    .from(ltiContextMembershipsTable)
    .innerJoin(membershipsTable, eq(membershipsTable.id, ltiContextMembershipsTable.membershipId))
    .innerJoin(
      identitiesTable,
      and(
        eq(identitiesTable.userId, membershipsTable.userId),
        eq(identitiesTable.kind, 'lti'),
        eq(identitiesTable.tenantId, context.tenantId),
        eq(identitiesTable.provider, context.issuer),
      ),
    )
    .where(and(eq(ltiContextMembershipsTable.contextId, context.id), eq(ltiContextMembershipsTable.listed, true), sql`${admittedAt} < ${before}`));

/**
 * Deletes the context's rows of listed memberships, not admitted since `before`, that another context also gave.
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
    .where(and(eq(rows.contextId, contextId), eq(membershipsTable.userId, userId), eq(rows.listed, true), sql`${admittedAt} < ${before}`));
  const shared = held.filter(({ shared }) => shared).map(({ id }) => id);
  if (shared.length) await ctx.var.db.delete(rows).where(and(eq(rows.contextId, contextId), inArray(rows.membershipId, shared)));
  return held.filter(({ shared }) => !shared).map(({ id, channelType, role }) => ({ id, channelType, role }));
};

interface RecordLtiImportOpts {
  id: string;
  readCount: number;
  issue: LtiImportIssue | null;
  /** The connection's service account, which the import writes as. */
  by: ActorId;
}

/** These refusals forget the member list address until a launch names it again. */
const forgetsAddress = new Set<LtiImportIssue | null>(['scope_not_granted', 'members_refused']);

/** Records a context's member import: when it ran, how many people it read and why it stopped short. */
export const recordLtiImport = async (ctx: DbContext, { id, readCount, issue, by }: RecordLtiImportOpts) => {
  const at = getIsoDate();
  await ctx.var.db
    .update(ltiContextsTable)
    .set({
      importRanAt: at,
      importReadCount: readCount,
      importIssue: issue,
      ...(forgetsAddress.has(issue) && { membershipsUrl: null }),
      ...updateStamps(by, at),
    })
    .where(eq(ltiContextsTable.id, id));
};

interface FindOrganizationLtiContextsOpts {
  tenantId: string;
  organizationId: string;
  /** One connection's contexts; every connection's when omitted. */
  connectionId?: string;
  /** Order by when a launch first recorded the context. */
  order: OrderDirection;
  offset: number;
  limit: number;
}

/** A page of the organization's LTI contexts and total, without contexts whose channel the caller cannot read. */
export async function findOrganizationLtiContexts(
  ctx: DbContext & TenantOrgIdsContext & AccessContext,
  { tenantId, organizationId, connectionId, order, offset, limit }: FindOrganizationLtiContextsOpts,
) {
  const mappedWhere = and(
    eq(ltiContextsTable.tenantId, tenantId),
    eq(ltiContextsTable.organizationId, organizationId),
    connectionId ? eq(ltiContextsTable.connectionId, connectionId) : undefined,
  );
  const mapped = await ctx.var.db
    .selectDistinct({ channelType: ltiContextsTable.channelType, channelId: ltiContextsTable.channelId })
    .from(ltiContextsTable)
    .where(mappedWhere);

  const channels = await Promise.all(
    appConfig.channelEntityTypes.map(async (channelType) => {
      const ids = mapped.flatMap((row) => (row.channelType === channelType ? [row.channelId] : []));
      if (!ids.length) return [];
      const table = getEntityTable(channelType);
      const readable: EntityModel<typeof channelType>[] = await ctx.var.db
        .select(servedColumns(table))
        // biome-ignore lint/suspicious/noExplicitAny: Drizzle .from() rejects generic table types (https://github.com/drizzle-team/drizzle-orm/issues/4367)
        .from(table as any)
        .where(and(readableChannelsWhere(ctx, table), inArray(table.id, ids)));
      return readable.map((channel) => pick(channel, channelBaseSchema.keyof().options));
    }),
  );
  const byId = new Map(channels.flat().map((channel) => [channel.id, channel]));
  if (!byId.size) return { items: [], total: 0 };

  const where = and(mappedWhere, inArray(ltiContextsTable.channelId, [...byId.keys()]));
  const orderBy = getOrderColumns({ sort: 'createdAt', order, columns: { createdAt: ltiContextsTable.createdAt }, tieBreaker: ltiContextsTable.id });
  const itemsQuery = ctx.var.db
    .select()
    .from(ltiContextsTable)
    .where(where)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);
  const { items: contexts, total } = await resolveListTotal(
    itemsQuery,
    exactTotal(ctx.var.db.select({ total: count() }).from(ltiContextsTable).where(where)),
  );
  const items = contexts.flatMap((context) => {
    const channel = byId.get(context.channelId);
    return channel ? [{ context, channel }] : [];
  });
  return { items, total };
}
