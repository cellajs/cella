import { accessScopes, policyMatrix, publicReadGrants } from '../../config/permissions-config.ts';
import type { EntityActionType, EntityType } from '../../types.ts';
import type { ProductBinding } from '../config-builder/types.ts';
import { draftVisibleTo } from '../published-rows.ts';
import type { AccessScope } from './access-scopes.ts';
import { bindingOf, boundHostIdOf, unboundSubject } from './bound-rows.ts';
import { getAllDecisions } from './engine/check.ts';
import { type EngineAccess, getDecisionsForAccesses } from './engine/resolve-access.ts';
import { resolveHierarchy } from './engine/resolve-hierarchy.ts';
import { mayGrantRole, type RoleGrant } from './engine/role-grant.ts';
import type { AccessMembership, PermissionCheckOptions, SubjectForPermission } from './engine/types.ts';

/**
 * A signed-in actor as the checks read it. `actorId` is a user or service account id. `scopes` is the mask of the API
 * key or access token that proved the caller, required so a hand-built actor states its mask (null = unmasked, what a
 * session passes) and can never fail open by omission.
 */
type ActorFields = { actorId: string; isSystemAdmin?: boolean; scopes: readonly AccessScope[] | null };

/**
 * Memberships and actor travel together, so no call site can pair one user's memberships with
 * another's actor. A visitor (a request with no actor) carries no memberships.
 */
export type Access<T extends AccessMembership = AccessMembership> = (ActorFields & { memberships: T[] }) | { visitor: true };

/**
 * The scope mask: a scoped API key or access token (one with `scopes`) may do less than its actor's grants allow,
 * never more. Unscoped access (a session, or `scopes: null`) passes untouched. A key or token whose scopes leave out
 * `user:read` reads no one.
 */
export const scopeAllows = (access: Access, entityType: EntityType, action: EntityActionType): boolean =>
  'visitor' in access || accessScopes.allows(access.scopes, entityType, action);

/** System admins bypass every check; a visitor holds nothing. */
const toEngineAccess = <T extends AccessMembership>(access: Access<T>): EngineAccess<T> =>
  'visitor' in access
    ? { memberships: [] }
    : { memberships: access.memberships, actorId: access.actorId, isSystemAdmin: access.isSystemAdmin === true };

export interface PermissionResult<T extends AccessMembership = AccessMembership> {
  allowed: boolean;
  /** The decision's `membership` (`PermissionDecision`). */
  membership: T | null;
}

// Every entry point injects the same public grants and reads elevation off the app's hierarchy. SQL collection
// predicates are the tested database-side projection of the same decisions.
const accessOptions = <T extends AccessMembership>(engineAccess: EngineAccess<T>): PermissionCheckOptions => ({
  publicGrants: publicReadGrants,
  actorId: engineAccess.actorId,
  isSystemAdmin: engineAccess.isSystemAdmin,
});

/** The request-path check. @see cella/docs/PERMISSIONS.md */
export const checkAccess = <T extends AccessMembership>(
  access: Access<T>,
  action: EntityActionType,
  subject: SubjectForPermission,
): PermissionResult<T> => {
  const engineAccess = toEngineAccess(access);
  const { can, membership } = getAllDecisions(policyMatrix, engineAccess.memberships, subject, accessOptions(engineAccess));
  return { allowed: can[action] && scopeAllows(access, subject.entityType, action), membership };
};

/** Whether the actor may hand out a role on a channel under the configured policies: `mayGrantRole`'s rule. */
export const checkRoleGrant = <T extends AccessMembership>(access: Access<T>, grant: RoleGrant): boolean => {
  const engineAccess = toEngineAccess(access);
  const options = accessOptions(engineAccess);
  const allows = (memberships: T[]) => getAllDecisions(policyMatrix, memberships, grant.subject, options).can[grant.action];
  return mayGrantRole(engineAccess.memberships, grant, allows, options);
};

/**
 * One actor, many rows (bulk splits and list reads), in one engine pass.
 * @returns Keyed by subject id, or `_idx:<position>` for a subject without one.
 */
export const checkAccessBatch = <T extends AccessMembership>(
  access: Access<T>,
  action: EntityActionType,
  subjects: SubjectForPermission[],
): Map<string, PermissionResult<T>> => {
  const engineAccess = toEngineAccess(access);
  const decisions = getAllDecisions(policyMatrix, engineAccess.memberships, subjects, accessOptions(engineAccess));
  const results = new Map<string, PermissionResult<T>>();
  subjects.forEach((subject, i) => {
    const key = subject.id ?? `_idx:${i}`;
    const decision = decisions.get(key);
    if (decision)
      results.set(key, { allowed: decision.can[action] && scopeAllows(access, subject.entityType, action), membership: decision.membership });
  });
  return results;
};

/**
 * Many actors, one row: stream fan-out. An access whose memberships the engine cannot read is denied alone.
 * @returns Whether each access may take the action, in their order. @see resolve-access.ts
 */
export const checkAccessFanout = (accesses: Access[], action: EntityActionType, subject: SubjectForPermission): boolean[] => {
  const decisions = getDecisionsForAccesses(policyMatrix, accesses.map(toEngineAccess), subject, { publicGrants: publicReadGrants });
  return decisions.map((can, i) => {
    const access = accesses[i];
    return can[action] && access !== undefined && scopeAllows(access, subject.entityType, action);
  });
};

/** The id of a subject's home channel, its deepest channel id. */
const homeIdOf = (subject: SubjectForPermission): string | null | undefined =>
  resolveHierarchy()
    .hierarchy.getOrderedAncestors(subject.entityType)
    .map((channelType) => subject.channelIds[channelType])
    .find(Boolean);

/** Whether `host` is the loaded host row `subject` names, homed in the same channel. */
const isBoundHost = (
  subject: SubjectForPermission,
  host: SubjectForPermission | null,
  productBindings?: readonly ProductBinding[],
): host is SubjectForPermission => {
  const hostId = boundHostIdOf(subject, productBindings);
  return (
    !!host &&
    !!hostId &&
    host.id === hostId &&
    host.entityType === bindingOf(subject.entityType, productBindings)?.hostProductType &&
    host.channelIds.organization === subject.channelIds.organization &&
    homeIdOf(host) === homeIdOf(subject)
  );
};

const actorIdOf = (access: Access): string | null => ('visitor' in access ? null : access.actorId);

/**
 * The check of a bound row, through its host row as the caller loaded it: read where the host reads, and any other
 * action where the host reads and the bound type's cell allows it. A host that is missing, another row than the one
 * the subject names, homed elsewhere, or a draft hidden from the actor denies. A scoped key without the bound type's
 * scope is refused too.
 * @param host - The host row as a subject (`buildSubjectFromEntity`), null when it is gone.
 */
export const checkBoundAccess = <T extends AccessMembership>(
  access: Access<T>,
  action: EntityActionType,
  subject: SubjectForPermission,
  host: SubjectForPermission | null,
  productBindings?: readonly ProductBinding[],
): PermissionResult<T> => {
  const denied = { allowed: false, membership: null };
  if (!isBoundHost(subject, host, productBindings) || !draftVisibleTo(host.row, actorIdOf(access))) return denied;
  if (!scopeAllows(access, subject.entityType, action)) return denied;
  const hostRead = checkAccess(access, 'read', host);
  if (!hostRead.allowed || action === 'read') return hostRead;
  return checkAccess(access, action, unboundSubject(subject, productBindings));
};

/**
 * {@link checkBoundAccess} for many actors and one bound row: stream fan-out and notifications.
 * @returns Whether each access may take the action, in their order.
 */
export const checkBoundAccessFanout = (
  accesses: Access[],
  action: EntityActionType,
  subject: SubjectForPermission,
  host: SubjectForPermission | null,
  productBindings?: readonly ProductBinding[],
): boolean[] => {
  if (!isBoundHost(subject, host, productBindings)) return accesses.map(() => false);
  const hostReads = checkAccessFanout(accesses, 'read', host);
  const ownCells = action === 'read' ? null : checkAccessFanout(accesses, action, unboundSubject(subject, productBindings));
  return accesses.map(
    (access, i) =>
      !!hostReads[i] && (ownCells?.[i] ?? true) && draftVisibleTo(host.row, actorIdOf(access)) && scopeAllows(access, subject.entityType, action),
  );
};

/**
 * {@link checkAccessBatch} with the bound rows among `subjects` decided through their hosts, which the caller loaded
 * (`findBoundHosts`): a bound row whose host is absent from `hosts` is refused.
 * @returns Keyed by subject id, or `_idx:<position>` for a subject without one.
 */
export const checkAccessBatchWithHosts = <T extends AccessMembership>(
  access: Access<T>,
  action: EntityActionType,
  subjects: SubjectForPermission[],
  hosts: ReadonlyMap<string, SubjectForPermission>,
  productBindings?: readonly ProductBinding[],
): Map<string, PermissionResult<T>> => {
  const results = checkAccessBatch(access, action, subjects);
  for (const subject of subjects) {
    const hostId = boundHostIdOf(subject, productBindings);
    if (hostId && subject.id) results.set(subject.id, checkBoundAccess(access, action, subject, hosts.get(hostId) ?? null, productBindings));
  }
  return results;
};
