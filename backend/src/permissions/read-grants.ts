import { and, eq, getColumns, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import {
  type Access,
  appConfig,
  hierarchy as appHierarchy,
  type ChannelEntityType,
  type ChannelIdColumns,
  type EntityHierarchy,
  type EntityType,
  entityIdColumnKey,
  type Grant,
  grantsOf,
  type PolicyMatrix,
  policyMatrix,
  type RowConditionName,
  resolveHierarchy,
  scopeAllows,
} from 'shared';
import type { ActorBinding } from '#/core/context';
import { bindingColumnOf } from '#/db/binding-columns';
import { ownDraftsWhere, publishedWhere } from '#/db/utils/draft-rows';

/**
 * What an access reads of one entity type: every row (`all`, a system admin's), or the rows its grants reach,
 * OR-combined. An empty list reads nothing.
 */
export type ReadGrants = 'all' | Grant[];

/** The rules read grants resolve under, each the app's unless a test passes a synthetic one. */
export interface ReadRules {
  policies?: PolicyMatrix;
  /** Elevation is read off it (`elevatedGrants`). */
  hierarchy?: EntityHierarchy;
}

/**
 * What the access reads of `entityType`: the engine's read grants (`grantsOf`), after two rules of its own. A system
 * admin reads every row, and an API key or access token whose access scopes leave out `<type>:read` reads none,
 * system admin or not.
 * @param organizationId - Counts the memberships of this organization alone, for a read inside it.
 */
export const readGrantsOf = (access: Access<ActorBinding>, entityType: EntityType, organizationId?: string, rules: ReadRules = {}): ReadGrants => {
  if ('visitor' in access || !scopeAllows(access, entityType, 'read')) return [];
  if (access.isSystemAdmin) return 'all';
  const inOrganization = ({ channelType, channelId, organizationId: id }: ActorBinding) =>
    (channelType === 'organization' ? channelId : id) === organizationId;
  const memberships = organizationId === undefined ? access.memberships : access.memberships.filter(inOrganization);
  return grantsOf(rules.policies ?? policyMatrix, memberships, entityType, rules).read;
};

/** A channel row: its id and the id columns of the channels above it. */
export type ChannelRow = { id: string } & Partial<ChannelIdColumns>;

/** A channel's id and the ids of the channels above it, by channel type: what `readsWholeChannel` asks about. */
export const channelIdsAt = (channelType: ChannelEntityType, channel: ChannelRow): Partial<Record<string, string | null>> => {
  const idAt: Partial<Record<string, string | null>> = { [channelType]: channel.id };
  for (const above of appHierarchy.getOrderedAncestors(channelType)) idAt[above] = channel[appConfig.entityIdColumnKeys[above]];
  return idAt;
};

/** Whether the grants read no row, whichever rows exist. */
export const readsNothing = (grants: ReadGrants): boolean => grants !== 'all' && grants.length === 0;

/**
 * Whether the grants read every row at or below a channel, whoever wrote it and wherever below it the row lives: `all`,
 * or a grant on the channel or one above it with no row condition that is not home-only. Only such a reader may see a
 * total or a newest stamp of the type: it tells nothing they could not list.
 * @param idAt - The channel's id and the ids of the channels above it, by channel type (`channelIdsAt`).
 */
export const readsWholeChannel = (grants: ReadGrants, idAt: Partial<Record<string, string | null>>): boolean =>
  grants === 'all' ||
  grants.some(({ channelType, channelIds, condition, homeOnly }) => {
    const id = idAt[channelType];
    return !condition && !homeOnly && !!id && channelIds.has(id);
  });

const noRow: SQL = sql`false`;

const columnOf = (table: AnyPgTable, columnName: string, reader: string): PgColumn => {
  const column: PgColumn | undefined = getColumns(table)[columnName];
  if (!column) throw new Error(`[Permission] The ${reader} reads column "${columnName}" which does not exist on the queried table`);
  return column;
};

/** A row condition as SQL, the same match `matchesRowCondition` makes for one row; a visitor never matches one that names an actor. */
const rowConditionWhere = (name: RowConditionName, table: AnyPgTable, access: Access): SQL => {
  switch (name) {
    case 'own': {
      const actorId = 'visitor' in access ? undefined : access.actorId;
      return actorId ? eq(columnOf(table, 'createdBy', `row condition "${name}"`), actorId) : noRow;
    }
    // A share opens one row by its code, never a list.
    case 'shared':
      return noRow;
  }
};

/**
 * Grants as SQL over a table of `entityType` rows, the same match the engine makes for one row: per grant, its
 * channel's id column in its ids (the row's own `id` for a channel table of that type), its row condition, and for a
 * home-only grant NULL in the id columns of the channels below. No row for an empty list.
 */
const grantsWhere = (grants: Grant[], table: AnyPgTable, entityType: string, access: Access, hierarchy?: EntityHierarchy): SQL => {
  const channels = resolveHierarchy({ hierarchy }).orderedChannels(entityType);
  const idColumn = (channelType: ChannelEntityType): PgColumn =>
    columnOf(table, channelType === entityType ? 'id' : entityIdColumnKey(channelType), `${channelType} grant`);

  const clauses = grants.flatMap(({ channelType, channelIds, condition, homeOnly }) => {
    const below = homeOnly ? channels.slice(0, channels.indexOf(channelType)) : [];
    const granted = and(
      inArray(idColumn(channelType), [...channelIds]),
      condition && rowConditionWhere(condition, table, access),
      ...below.map((deeper) => isNull(idColumn(deeper))),
    );
    return granted ? [granted] : [];
  });
  // A fresh SQL each time: a caller may append to the one it gets.
  return or(...clauses) ?? sql`false`;
};

/**
 * The read grants of a product type or `user` as SQL, never unset: an empty list cannot become a missing filter that
 * leaks the table. `all` reads the rows of `organizationId`.
 * @param organizationId - The organization the grants were resolved for.
 */
export const readGrantsWhere = (
  grants: ReadGrants,
  table: AnyPgTable,
  entityType: string,
  access: Access,
  organizationId: string,
  rules: ReadRules = {},
): SQL =>
  grants === 'all'
    ? eq(columnOf(table, 'organizationId', 'organization filter'), organizationId)
    : grantsWhere(grants, table, entityType, access, rules.hierarchy);

/**
 * The read grants of a product type as the two sets the engine's read splits into: the rows a list holds (`listed`:
 * published and bound to no host, since a bound row is read only through its host) and the actor's own drafts among
 * the same rows (`ownDrafts`), which no list holds. No own draft for a visitor or a table without drafts.
 */
export const productRowsWhere = (...granted: Parameters<typeof readGrantsWhere>): { listed: SQL; ownDrafts: SQL } => {
  const [, table, , access] = granted;
  const where = readGrantsWhere(...granted);
  const bindingColumn = bindingColumnOf(table);
  const unbound = (bindingColumn && and(where, isNull(bindingColumn))) ?? where;
  const ownDrafts = 'visitor' in access ? undefined : ownDraftsWhere(table, access.actorId);
  return {
    listed: and(unbound, publishedWhere(table)) ?? sql`false`,
    ownDrafts: (ownDrafts && and(unbound, ownDrafts)) ?? sql`false`,
  };
};

/**
 * The rows of a channel table of `channelType` the access reads, as SQL: the single-row read decision
 * (`getValidChannel`'s) for every row at once. A draft channel reads for a member of it and for whoever may update it;
 * an API key or access token whose access scopes leave out `<type>:read` reads none.
 * @returns undefined where the access reads every row, as a system admin does.
 */
export const readableChannelsWhere = (access: Access<ActorBinding>, table: AnyPgTable, channelType: ChannelEntityType, rules: ReadRules = {}) => {
  if ('visitor' in access || !scopeAllows(access, channelType, 'read')) return sql`false`;
  if (access.isSystemAdmin) return undefined;

  const { hierarchy } = resolveHierarchy(rules);
  const grants = grantsOf(rules.policies ?? policyMatrix, access.memberships, channelType, rules);
  const read = grantsWhere(grants.read, table, channelType, access, hierarchy);
  if (!hierarchy.canDraft(channelType)) return read;

  const memberOf = access.memberships.flatMap((membership) => (membership.channelType === channelType ? [membership.channelId] : []));
  const shownDraft = or(
    isNotNull(columnOf(table, 'publishedAt', 'draft rule')),
    memberOf.length ? inArray(columnOf(table, 'id', 'draft rule'), memberOf) : undefined,
    grants.update.length ? grantsWhere(grants.update, table, channelType, access, hierarchy) : undefined,
  );
  return and(read, shownDraft) ?? sql`false`;
};
