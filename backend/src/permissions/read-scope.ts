import { and, eq, getColumns, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import {
  type Access,
  type ActionScope,
  type ChannelEntityType,
  type EntityHierarchy,
  type EntityType,
  entityIdColumnKey,
  type PolicyMatrix,
  policyMatrix,
  type RowConditionName,
  resolveHierarchy,
  resolveScopes,
  scopeAllows,
} from 'shared';
import type { ActorBinding } from '#/core/context';
import { bindingColumnOf } from '#/db/binding-columns';
import { ownDraftsPredicate, publishedRowsPredicate } from '#/db/utils/published-predicate';

/**
 * What an access reads of one entity type: every row (`all`, a system admin's), or the rows its scopes reach,
 * OR-combined. An empty list reads nothing.
 */
export type ReadScope = 'all' | ActionScope[];

/** The rules a read scope resolves under, each the app's unless a test passes a synthetic one. */
export interface ReadRules {
  policies?: PolicyMatrix;
  /** Elevation is read off it (`elevatedGrants`). */
  hierarchy?: EntityHierarchy;
}

/**
 * What the access reads of `entityType`: the engine's read scopes (`resolveScopes`) behind its two gates. A system
 * admin reads every row, and a scoped API key or access token without `<type>:read` reads none, system admin or not.
 * @param organizationId - Counts the memberships of this organization alone, for a read inside it.
 */
export const readScopeOf = (access: Access<ActorBinding>, entityType: EntityType, organizationId?: string, rules: ReadRules = {}): ReadScope => {
  if ('visitor' in access || !scopeAllows(access, entityType, 'read')) return [];
  if (access.isSystemAdmin) return 'all';
  const inOrganization = ({ channelType, channelId, organizationId: id }: ActorBinding) =>
    (channelType === 'organization' ? channelId : id) === organizationId;
  const memberships = organizationId === undefined ? access.memberships : access.memberships.filter(inOrganization);
  return resolveScopes(rules.policies ?? policyMatrix, memberships, entityType, rules).read;
};

/** Whether the scope reads no row, whichever rows exist. */
export const readsNothing = (scope: ReadScope): boolean => scope !== 'all' && scope.length === 0;

/**
 * Whether the scope reads every row at or below a channel, whoever wrote it and wherever below it the row lives: `all`,
 * or a scope on the channel or one above it with no row condition that is not home-only.
 * @param idAt - The channel's id and the ids of the channels above it, by channel type.
 */
export const readsWholeChannel = (scope: ReadScope, idAt: Partial<Record<string, string | null>>): boolean =>
  scope === 'all' ||
  scope.some(({ channelType, channelIds, condition, homeOnly }) => {
    const id = idAt[channelType];
    return !condition && !homeOnly && !!id && channelIds.has(id);
  });

const noRow: SQL = sql`false`;

const columnOf = (table: AnyPgTable, columnName: string, reader: string): PgColumn => {
  const column: PgColumn | undefined = getColumns(table)[columnName];
  if (!column) throw new Error(`[Permission] The ${reader} reads column "${columnName}" which does not exist on the queried table`);
  return column;
};

/** SQL twin of the check-form `matchesRowCondition` (parity-tested); a visitor never matches an actor-bound form. */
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
 * Scopes as SQL over a table of `entityType` rows, the twin of the engine's single-row match: per scope, its channel's
 * id column in its ids (the row's own `id` for a channel table of that type), its row condition, and for a home-only
 * scope NULL in the id columns of the channels below. No row for an empty list.
 */
const scopesWhere = (scopes: ActionScope[], table: AnyPgTable, entityType: string, access: Access, hierarchy?: EntityHierarchy): SQL => {
  const channels = resolveHierarchy({ hierarchy }).orderedChannels(entityType);
  const idColumn = (channelType: ChannelEntityType): PgColumn =>
    columnOf(table, channelType === entityType ? 'id' : entityIdColumnKey(channelType), `${channelType} scope`);

  const clauses = scopes.flatMap(({ channelType, channelIds, condition, homeOnly }) => {
    const below = homeOnly ? channels.slice(0, channels.indexOf(channelType)) : [];
    const scoped = and(
      inArray(idColumn(channelType), [...channelIds]),
      condition && rowConditionWhere(condition, table, access),
      ...below.map((deeper) => isNull(idColumn(deeper))),
    );
    return scoped ? [scoped] : [];
  });
  // A fresh SQL each time: a caller may append to the one it gets.
  return or(...clauses) ?? sql`false`;
};

/**
 * A read scope of a product type or `user` as SQL, never unset: an empty scope cannot become a missing filter that
 * leaks the table. `all` reads the rows of `organizationId`.
 * @param organizationId - The organization the scope was resolved for.
 */
export const readScopeWhere = (
  scope: ReadScope,
  table: AnyPgTable,
  entityType: string,
  access: Access,
  organizationId: string,
  rules: ReadRules = {},
): SQL =>
  scope === 'all'
    ? eq(columnOf(table, 'organizationId', 'organization scope'), organizationId)
    : scopesWhere(scope, table, entityType, access, rules.hierarchy);

/**
 * A read scope of a product type as the two sets the engine's read splits into: the rows a list holds (`listed`:
 * published and bound to no host, since a bound row is read only through its host) and the actor's own drafts among
 * the same rows (`ownDrafts`), which no list holds. No own draft for a visitor or a table without drafts.
 */
export const productRowsWhere = (...scoped: Parameters<typeof readScopeWhere>): { listed: SQL; ownDrafts: SQL } => {
  const [, table, , access] = scoped;
  const where = readScopeWhere(...scoped);
  const bindingColumn = bindingColumnOf(table);
  const unbound = (bindingColumn && and(where, isNull(bindingColumn))) ?? where;
  const ownDrafts = 'visitor' in access ? undefined : ownDraftsPredicate(table, access.actorId);
  return {
    listed: and(unbound, publishedRowsPredicate(table)) ?? sql`false`,
    ownDrafts: (ownDrafts && and(unbound, ownDrafts)) ?? sql`false`,
  };
};

/**
 * The rows of a channel table of `channelType` the access reads, as SQL: the single-row read decision
 * (`getValidChannel`'s) for every row at once. A draft channel reads for a member of it and for whoever may update it;
 * a scoped API key or access token without `<type>:read` reads none.
 * @returns undefined where the access reads every row, as a system admin does.
 */
export const readableChannelsWhere = (access: Access<ActorBinding>, table: AnyPgTable, channelType: ChannelEntityType, rules: ReadRules = {}) => {
  if ('visitor' in access || !scopeAllows(access, channelType, 'read')) return sql`false`;
  if (access.isSystemAdmin) return undefined;

  const { hierarchy } = resolveHierarchy(rules);
  const scopes = resolveScopes(rules.policies ?? policyMatrix, access.memberships, channelType, rules);
  const read = scopesWhere(scopes.read, table, channelType, access, hierarchy);
  if (!hierarchy.canDraft(channelType)) return read;

  const memberOf = access.memberships.flatMap((membership) => (membership.channelType === channelType ? [membership.channelId] : []));
  const shownDraft = or(
    isNotNull(columnOf(table, 'publishedAt', 'draft rule')),
    memberOf.length ? inArray(columnOf(table, 'id', 'draft rule'), memberOf) : undefined,
    scopes.update.length ? scopesWhere(scopes.update, table, channelType, access, hierarchy) : undefined,
  );
  return and(read, shownDraft) ?? sql`false`;
};
