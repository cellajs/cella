import { accessScopes, policyMatrix, visitorViews } from '../../config/permissions-config.ts';
import type { ChannelEntityType, EntityActionType, EntityType } from '../../types.ts';
import type { ProductBinding } from '../config-builder/types.ts';
import type { AccessScope } from './access-scopes.ts';
import { boundHostIdOf, productBindingOf, unboundRow } from './bound-rows.ts';
import {
  type ChannelReadGrants,
  channelReadGrantsOf,
  type EngineAccess,
  type Grant,
  getAllDecisions,
  getDecisionsForAccesses,
  hidesProductDraft,
  type OrganizationBinding,
  readGrantsOf,
} from './engine/check.ts';
import { resolveHierarchy } from './engine/resolve-hierarchy.ts';
import { mayAssignRole, type RoleAssignment } from './engine/role-assignment.ts';
import type { Binding, PermissionCheckOptions, RowToCheck } from './engine/types.ts';

/**
 * A signed-in actor as the checks read it. `actorId` is a user or service account id. `scopes` is the mask of the API
 * key or access token that proved the caller, required so a hand-built actor states its mask (null = unmasked, what a
 * session passes) and can never fail open by omission.
 */
type ActorFields = { actorId: string; isSystemAdmin?: boolean; scopes: readonly AccessScope[] | null };

/**
 * Bindings and actor travel together: no call site can pair one user's bindings with another's actor. A visitor (a
 * request with no actor) carries no bindings, and the share code it presents, if any.
 */
export type Access<T extends Binding = Binding> = (ActorFields & { bindings: T[] }) | { visitor: true; shareCode?: string };

/**
 * The access scopes: an API key or access token that holds some (`scopes`) may do less than its actor's grants allow,
 * never more. Access without any (a session, or `scopes: null`) passes untouched. A key or token whose scopes leave out
 * `user:read` reads no one.
 */
export const scopeAllows = (access: Access, entityType: EntityType, action: EntityActionType): boolean =>
  'visitor' in access || accessScopes.allows(access.scopes, entityType, action);

/** System admins bypass every check; a visitor holds nothing but the share code it presents. */
const toEngineAccess = <T extends Binding>(access: Access<T>): EngineAccess<T> =>
  'visitor' in access
    ? { bindings: [], shareCode: access.shareCode }
    : { bindings: access.bindings, actorId: access.actorId, isSystemAdmin: access.isSystemAdmin === true };

export interface PermissionResult<T extends Binding = Binding> {
  allowed: boolean;
  /** The decision's `membership` (`PermissionDecision`). */
  membership: T | null;
}

/** The product bindings a check reads: the app's own (`undefined`), or a test's own through `checksUnderBindings`. */
type ProductBindings = readonly ProductBinding[] | undefined;

// Every entry point injects the same visitor views and reads elevation off the app's hierarchy.
const accessOptions = <T extends Binding>(engineAccess: EngineAccess<T>, productBindings: ProductBindings): PermissionCheckOptions => ({
  visitorViews,
  actorId: engineAccess.actorId,
  isSystemAdmin: engineAccess.isSystemAdmin,
  shareCode: engineAccess.shareCode,
  productBindings,
});

/** The id of a row's home channel, its deepest channel id. */
const homeIdOf = (row: RowToCheck): string | null | undefined =>
  resolveHierarchy()
    .hierarchy.getOrderedAncestors(row.entityType)
    .map((channelType) => row.channelIds[channelType])
    .find(Boolean);

/** Whether `host` is the loaded host row `row` names, homed in the same channel. */
const isBoundHost = (row: RowToCheck, host: RowToCheck | null, productBindings: ProductBindings): host is RowToCheck => {
  const hostId = boundHostIdOf(row, productBindings);
  return (
    !!host &&
    !!hostId &&
    host.id === hostId &&
    host.entityType === productBindingOf(row.entityType, productBindings)?.hostProductType &&
    host.channelIds.organization === row.channelIds.organization &&
    homeIdOf(host) === homeIdOf(row)
  );
};

const actorIdOf = (access: Access): string | undefined => ('visitor' in access ? undefined : access.actorId);

/** The draft rule of the bound row itself; its host's is the host check's. */
const hidesBoundDraft = (row: RowToCheck, access: Access): boolean => hidesProductDraft(row, actorIdOf(access), resolveHierarchy().hierarchy);

const decide = <T extends Binding>(
  productBindings: ProductBindings,
  access: Access<T>,
  action: EntityActionType,
  row: RowToCheck,
  host: RowToCheck | null,
): PermissionResult<T> => {
  if (boundHostIdOf(row, productBindings) !== null) {
    const denied = { allowed: false, membership: null };
    if (!isBoundHost(row, host, productBindings) || hidesBoundDraft(row, access)) return denied;
    if (!scopeAllows(access, row.entityType, action)) return denied;
    const hostRead = decide(productBindings, access, 'read', host, null);
    if (!hostRead.allowed || action === 'read') return hostRead;
    return decide(productBindings, access, action, unboundRow(row, productBindings), null);
  }
  const engineAccess = toEngineAccess(access);
  const { can, membership } = getAllDecisions(policyMatrix, engineAccess.bindings, row, accessOptions(engineAccess, productBindings));
  return { allowed: can[action] && scopeAllows(access, row.entityType, action), membership };
};

const decideBatch = <T extends Binding>(
  productBindings: ProductBindings,
  access: Access<T>,
  action: EntityActionType,
  rows: RowToCheck[],
  hosts: ReadonlyMap<string, RowToCheck>,
): Map<string, PermissionResult<T>> => {
  const engineAccess = toEngineAccess(access);
  const decisions = getAllDecisions(policyMatrix, engineAccess.bindings, rows, accessOptions(engineAccess, productBindings));
  const results = new Map<string, PermissionResult<T>>();
  rows.forEach((row, i) => {
    const key = row.id ?? `_idx:${i}`;
    const hostId = boundHostIdOf(row, productBindings);
    const decision = decisions.get(key);
    if (hostId !== null) results.set(key, decide(productBindings, access, action, row, (hostId && hosts.get(hostId)) || null));
    else if (decision)
      results.set(key, { allowed: decision.can[action] && scopeAllows(access, row.entityType, action), membership: decision.membership });
  });
  return results;
};

const decideFanout = (
  productBindings: ProductBindings,
  accesses: Access[],
  action: EntityActionType,
  row: RowToCheck,
  host: RowToCheck | null,
): boolean[] => {
  if (boundHostIdOf(row, productBindings) !== null) {
    if (!isBoundHost(row, host, productBindings)) return accesses.map(() => false);
    const hostReads = decideFanout(productBindings, accesses, 'read', host, null);
    const ownCells = action === 'read' ? null : decideFanout(productBindings, accesses, action, unboundRow(row, productBindings), null);
    return accesses.map(
      (access, i) => !!hostReads[i] && (ownCells?.[i] ?? true) && !hidesBoundDraft(row, access) && scopeAllows(access, row.entityType, action),
    );
  }
  const decisions = getDecisionsForAccesses(policyMatrix, accesses.map(toEngineAccess), row, {
    visitorViews,
    productBindings,
  });
  return decisions.map((can, i) => {
    const access = accesses[i];
    return can[action] && access !== undefined && scopeAllows(access, row.entityType, action);
  });
};

/**
 * The request-path check. A bound row is decided through `host`, its host row as the caller loaded it
 * (`findBoundHosts`): read where the host reads, and any other action where the host reads and the bound type's cell
 * allows it. A host that is missing, another row than the one named or homed elsewhere denies, and a draft
 * host or bound row decides as the engine's draft rule says. @see cella/docs/PERMISSIONS.md
 */
export const checkAccess = <T extends Binding>(
  access: Access<T>,
  action: EntityActionType,
  row: RowToCheck,
  host: RowToCheck | null = null,
): PermissionResult<T> => decide(undefined, access, action, row, host);

/**
 * What the access reads of a product type or `user` inside one organization, as the grants a list turns into SQL
 * (`readGrantsOf`). An API key or access token whose access scopes leave out `<type>:read` reads none, system admin or not.
 */
export const readGrants = <T extends OrganizationBinding>(access: Access<T>, entityType: EntityType, organizationId: string): Grant[] =>
  scopeAllows(access, entityType, 'read') ? readGrantsOf(policyMatrix, toEngineAccess(access), entityType, organizationId) : [];

/**
 * What the access reads of the channels of `channelType`, as the grants a channel list turns into SQL
 * (`channelReadGrantsOf`). An API key or access token whose access scopes leave out `<type>:read` reads none.
 */
export const channelReadGrants = (access: Access, channelType: ChannelEntityType): ChannelReadGrants =>
  scopeAllows(access, channelType, 'read') ? channelReadGrantsOf(policyMatrix, toEngineAccess(access), channelType) : { everyRow: false, read: [] };

/** Whether the actor may hand out a role on a channel under the configured policies: `mayAssignRole`'s rule. */
export const checkRoleAssignment = <T extends Binding>(access: Access<T>, assignment: RoleAssignment): boolean => {
  const engineAccess = toEngineAccess(access);
  const options = accessOptions(engineAccess, undefined);
  const allows = (bindings: T[]) => getAllDecisions(policyMatrix, bindings, assignment.channel, options).can[assignment.action];
  return mayAssignRole(engineAccess.bindings, assignment, allows, options);
};

/**
 * One actor, many rows (bulk splits and list reads), in one engine pass. A bound row is decided as `checkAccess` decides
 * it, through its host in `hosts`, keyed by host id: a bound row whose host is absent is refused.
 * @returns Keyed by row id, or `_idx:<position>` for a row without one.
 */
export const checkAccessPerRow = <T extends Binding>(
  access: Access<T>,
  action: EntityActionType,
  rows: RowToCheck[],
  hosts: ReadonlyMap<string, RowToCheck> = new Map(),
): Map<string, PermissionResult<T>> => decideBatch(undefined, access, action, rows, hosts);

/**
 * Many actors, one row: stream fan-out and notifications. A bound row is decided as `checkAccess` decides it, through
 * `host`. An access whose bindings the engine cannot read is denied alone.
 * @returns Whether each access may take the action, in their order.
 */
export const checkAccessPerActor = (accesses: Access[], action: EntityActionType, row: RowToCheck, host: RowToCheck | null = null): boolean[] =>
  decideFanout(undefined, accesses, action, row, host);

/** Test-only, through `shared/testing/policies`: the three checks under bindings of a test's own, where the app declares none. */
export const checksUnderBindings = (productBindings: readonly ProductBinding[]) => ({
  checkAccess: <T extends Binding>(
    access: Access<T>,
    action: EntityActionType,
    row: RowToCheck,
    host: RowToCheck | null = null,
  ): PermissionResult<T> => decide(productBindings, access, action, row, host),
  checkAccessPerRow: <T extends Binding>(
    access: Access<T>,
    action: EntityActionType,
    rows: RowToCheck[],
    hosts: ReadonlyMap<string, RowToCheck> = new Map(),
  ): Map<string, PermissionResult<T>> => decideBatch(productBindings, access, action, rows, hosts),
  checkAccessPerActor: (accesses: Access[], action: EntityActionType, row: RowToCheck, host: RowToCheck | null = null): boolean[] =>
    decideFanout(productBindings, accesses, action, row, host),
});
