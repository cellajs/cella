// review:unreviewed

import { and, eq, getColumns, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import {
  appConfig,
  type ChannelEntityType,
  type ChannelIdColumns,
  type ChannelReadGrants,
  entityIdColumnKey,
  type Grant,
  hierarchy,
  type RowConditionName,
} from 'shared';
import { unhandled } from 'shared/utils/unhandled';
import { unboundWhere } from '#/db/bound-host-columns';
import { publishedWhere } from '#/db/utils/draft-rows';

/** A channel row: its id and the id columns of the channels above it. */
export type ChannelRow = { id: string } & Partial<ChannelIdColumns>;

/**
 * A channel's id and the ids of the channels above it, keyed by channel type.
 * @throws Error for a row that names no organization: a narrowed select must not read as a channel in no organization.
 */
export const channelIdsAt = (channelType: ChannelEntityType, channel: ChannelRow) => {
  const organization = channelType === 'organization' ? channel.id : channel.organizationId;
  if (!organization) throw new Error(`[Permission] A ${channelType} row without its organization id: every read of its counts selects it.`);
  const idAt: Partial<Record<string, string | null>> = { [channelType]: channel.id };
  for (const above of hierarchy.getOrderedAncestors(channelType)) idAt[above] = channel[appConfig.entityIdColumnKeys[above]];
  return { ...idAt, organization };
};

const columnOf = (table: AnyPgTable, columnName: string, reader: string): PgColumn => {
  const column: PgColumn | undefined = getColumns(table)[columnName];
  if (!column) throw new Error(`[Permission] The ${reader} reads column "${columnName}" which does not exist on the queried table`);
  return column;
};

/** A row condition as SQL: the same match `matchesRowCondition` makes for one row. */
const rowConditionWhere = (name: RowConditionName, table: AnyPgTable, actorId: string | undefined): SQL => {
  switch (name) {
    case 'own':
      return actorId ? eq(columnOf(table, 'createdBy', `row condition "${name}"`), actorId) : sql`false`;
    // A share opens one row by its code, never a list.
    case 'shared':
      return sql`false`;
    default:
      return unhandled(name);
  }
};

/**
 * Grants as SQL over a table of `entityType` rows, the same match the engine makes for one row.
 * An empty list matches no row: a missing grant never becomes a missing filter.
 * @param actorId - The actor a row condition names, absent for a visitor.
 */
export const grantsWhere = (grants: readonly Grant[], table: AnyPgTable, entityType: string, actorId: string | undefined): SQL => {
  const idColumn = (channelType: ChannelEntityType): PgColumn =>
    columnOf(table, channelType === entityType ? 'id' : entityIdColumnKey(channelType), `${channelType} grant`);
  const clauses = grants.map(({ channelType, channelIds, condition, notIn }) =>
    and(
      inArray(idColumn(channelType), [...channelIds]),
      condition && rowConditionWhere(condition, table, actorId),
      ...notIn.map((below) => isNull(idColumn(below))),
    ),
  );
  // A fresh SQL per call: the SQL returned may be appended to.
  return or(...clauses) ?? sql`false`;
};

/** The published, unbound rows among `granted` that a list holds: a bound row is read only through its host. */
export const listedWhere = (granted: SQL, table: AnyPgTable): SQL => and(granted, unboundWhere(table), publishedWhere(table)) ?? granted;

/** The unbound drafts `actorId` wrote among `granted`: a draft is its author's alone, and no list holds it. */
export const ownDraftsAmongWhere = (granted: SQL, table: AnyPgTable, actorId: string | undefined): SQL => {
  const columns: Record<string, PgColumn | undefined> = getColumns(table);
  const { createdBy, publishedAt } = columns;
  if (!actorId || !createdBy || !publishedAt) return sql`false`;
  return and(granted, unboundWhere(table), isNull(publishedAt), eq(createdBy, actorId)) ?? sql`false`;
};

/** A channel type's read grants as SQL: rows `read` reaches, a draft among them only where `drafts` reaches it too. */
export const channelGrantsWhere = ({ read, drafts }: ChannelReadGrants, table: AnyPgTable, channelType: string, actorId: string | undefined): SQL => {
  const granted = grantsWhere(read, table, channelType, actorId);
  const shown = drafts && or(isNotNull(columnOf(table, 'publishedAt', 'draft rule')), grantsWhere(drafts, table, channelType, actorId));
  return and(granted, shown) ?? granted;
};
