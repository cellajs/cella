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
 * `actorId` is a user or service account id; `scopes` is the API key's or access token's mask, null for a session.
 * `scopes` is required: a hand-built actor must state its mask and never fails open by omission.
 */
type ActorFields = { actorId: string; isSystemAdmin?: boolean; scopes: readonly AccessScope[] | null };

/** Bindings travel with their actor: no call site can pair one user's bindings with another user's actor. */
export type Access<T extends Binding = Binding> = (ActorFields & { bindings: T[] }) | { visitor: true; shareCode?: string };

/**
 * `scopes` of an API key or access token narrow what its actor's grants allow, never widen it; null (a session) passes.
 * A key or token whose scopes leave out `user:read` reads no one.
 */
export const scopeAllows = (access: Access, entityType: EntityType, action: EntityActionType): boolean =>
  'visitor' in access || accessScopes.allows(access.scopes, entityType, action);

/**
 * A system admin passes every policy cell, but not the product draft rule, a bound row's host check or access scopes.
 */
const toEngineAccess = <T extends Binding>(access: Access<T>): EngineAccess<T> =>
  'visitor' in access
    ? { bindings: [], shareCode: access.shareCode }
    : { bindings: access.bindings, actorId: access.actorId, isSystemAdmin: access.isSystemAdmin === true };

export interface PermissionResult<T extends Binding = Binding> {
  allowed: boolean;
  membership: T | null;
}

/** `undefined` reads the app's own product bindings. */
type ProductBindings = readonly ProductBinding[] | undefined;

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

/** Applies the draft rule to the bound row itself; the host's own read check applies it to the host. */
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
 * A bound row reads where `host` reads, and takes another action only where the bound type's cell allows it too.
 * A `host` that is missing, not the named row or homed elsewhere denies; drafts follow the draft rule.
 * @see cella/docs/PERMISSIONS.md
 */
export const checkAccess = <T extends Binding>(
  access: Access<T>,
  action: EntityActionType,
  row: RowToCheck,
  host: RowToCheck | null = null,
): PermissionResult<T> => decide(undefined, access, action, row, host);

/**
 * What the access reads of a product type or `user` in one organization, as grants a list turns into SQL.
 * None when its access scopes leave out `<type>:read`, also for a system admin.
 */
export const readGrants = <T extends OrganizationBinding>(access: Access<T>, entityType: EntityType, organizationId: string): Grant[] =>
  scopeAllows(access, entityType, 'read') ? readGrantsOf(policyMatrix, toEngineAccess(access), entityType, organizationId) : [];

/** What the access reads of `channelType` channels; none when its access scopes leave out `<type>:read`. */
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
 * One actor, many rows, in one engine pass; a bound row decides as in `checkAccess`, through its host in `hosts`.
 * `hosts` is keyed by host id: a bound row whose host is absent is refused.
 * @returns Keyed by row id, or `_idx:<position>` for a row without one.
 */
export const checkAccessPerRow = <T extends Binding>(
  access: Access<T>,
  action: EntityActionType,
  rows: RowToCheck[],
  hosts: ReadonlyMap<string, RowToCheck> = new Map(),
): Map<string, PermissionResult<T>> => decideBatch(undefined, access, action, rows, hosts);

/**
 * Many actors, one row (bound rows decide as in `checkAccess`); an access with unreadable bindings is denied alone.
 * @returns Whether each access may take the action, in their order.
 */
export const checkAccessPerActor = (accesses: Access[], action: EntityActionType, row: RowToCheck, host: RowToCheck | null = null): boolean[] =>
  decideFanout(undefined, accesses, action, row, host);

/** Test-only: the three checks under product bindings a test declares, for an app that declares none. */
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
