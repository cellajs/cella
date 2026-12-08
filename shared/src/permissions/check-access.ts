import { accessScopes, policyMatrix, visitorViews } from '../../config/permissions-config.ts';
import type { EntityActionType, EntityType } from '../../types.ts';
import type { ProductBinding } from '../config-builder/types.ts';
import type { AccessScope } from './access-scopes.ts';
import { bindingOf, boundHostIdOf, unboundSubject } from './bound-rows.ts';
import { getAllDecisions, hidesProductDraft } from './engine/check.ts';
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
 * another's actor. A visitor (a request with no actor) carries no memberships, and the share code it presents, if any.
 */
export type Access<T extends AccessMembership = AccessMembership> = (ActorFields & { memberships: T[] }) | { visitor: true; shareCode?: string };

/**
 * The scope mask: a scoped API key or access token (one with `scopes`) may do less than its actor's grants allow,
 * never more. Unscoped access (a session, or `scopes: null`) passes untouched. A key or token whose scopes leave out
 * `user:read` reads no one.
 */
export const scopeAllows = (access: Access, entityType: EntityType, action: EntityActionType): boolean =>
  'visitor' in access || accessScopes.allows(access.scopes, entityType, action);

/** System admins bypass every check; a visitor holds nothing but the share code it presents. */
const toEngineAccess = <T extends AccessMembership>(access: Access<T>): EngineAccess<T> =>
  'visitor' in access
    ? { memberships: [], shareCode: access.shareCode }
    : { memberships: access.memberships, actorId: access.actorId, isSystemAdmin: access.isSystemAdmin === true };

export interface PermissionResult<T extends AccessMembership = AccessMembership> {
  allowed: boolean;
  /** The decision's `membership` (`PermissionDecision`). */
  membership: T | null;
}

/** The product bindings a check reads: the app's own (`undefined`), or a test's own through `checksUnderBindings`. */
type Bindings = readonly ProductBinding[] | undefined;

// Every entry point injects the same visitor views and reads elevation off the app's hierarchy. SQL collection
// predicates are the tested database-side projection of the same decisions.
const accessOptions = <T extends AccessMembership>(engineAccess: EngineAccess<T>, productBindings: Bindings): PermissionCheckOptions => ({
  visitorViews,
  actorId: engineAccess.actorId,
  isSystemAdmin: engineAccess.isSystemAdmin,
  shareCode: engineAccess.shareCode,
  productBindings,
});

/** The id of a subject's home channel, its deepest channel id. */
const homeIdOf = (subject: SubjectForPermission): string | null | undefined =>
  resolveHierarchy()
    .hierarchy.getOrderedAncestors(subject.entityType)
    .map((channelType) => subject.channelIds[channelType])
    .find(Boolean);

/** Whether `host` is the loaded host row `subject` names, homed in the same channel. */
const isBoundHost = (subject: SubjectForPermission, host: SubjectForPermission | null, productBindings: Bindings): host is SubjectForPermission => {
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

const actorIdOf = (access: Access): string | undefined => ('visitor' in access ? undefined : access.actorId);

/** The draft rule of the bound row itself; its host's is the host check's. */
const hidesBoundDraft = (subject: SubjectForPermission, access: Access): boolean =>
  hidesProductDraft(subject, actorIdOf(access), resolveHierarchy().hierarchy);

const decide = <T extends AccessMembership>(
  productBindings: Bindings,
  access: Access<T>,
  action: EntityActionType,
  subject: SubjectForPermission,
  host: SubjectForPermission | null,
): PermissionResult<T> => {
  if (boundHostIdOf(subject, productBindings) !== null) {
    const denied = { allowed: false, membership: null };
    if (!isBoundHost(subject, host, productBindings) || hidesBoundDraft(subject, access)) return denied;
    if (!scopeAllows(access, subject.entityType, action)) return denied;
    const hostRead = decide(productBindings, access, 'read', host, null);
    if (!hostRead.allowed || action === 'read') return hostRead;
    return decide(productBindings, access, action, unboundSubject(subject, productBindings), null);
  }
  const engineAccess = toEngineAccess(access);
  const { can, membership } = getAllDecisions(policyMatrix, engineAccess.memberships, subject, accessOptions(engineAccess, productBindings));
  return { allowed: can[action] && scopeAllows(access, subject.entityType, action), membership };
};

const decideBatch = <T extends AccessMembership>(
  productBindings: Bindings,
  access: Access<T>,
  action: EntityActionType,
  subjects: SubjectForPermission[],
  hosts: ReadonlyMap<string, SubjectForPermission>,
): Map<string, PermissionResult<T>> => {
  const engineAccess = toEngineAccess(access);
  const decisions = getAllDecisions(policyMatrix, engineAccess.memberships, subjects, accessOptions(engineAccess, productBindings));
  const results = new Map<string, PermissionResult<T>>();
  subjects.forEach((subject, i) => {
    const key = subject.id ?? `_idx:${i}`;
    const hostId = boundHostIdOf(subject, productBindings);
    const decision = decisions.get(key);
    if (hostId !== null) results.set(key, decide(productBindings, access, action, subject, (hostId && hosts.get(hostId)) || null));
    else if (decision)
      results.set(key, { allowed: decision.can[action] && scopeAllows(access, subject.entityType, action), membership: decision.membership });
  });
  return results;
};

const decideFanout = (
  productBindings: Bindings,
  accesses: Access[],
  action: EntityActionType,
  subject: SubjectForPermission,
  host: SubjectForPermission | null,
): boolean[] => {
  if (boundHostIdOf(subject, productBindings) !== null) {
    if (!isBoundHost(subject, host, productBindings)) return accesses.map(() => false);
    const hostReads = decideFanout(productBindings, accesses, 'read', host, null);
    const ownCells = action === 'read' ? null : decideFanout(productBindings, accesses, action, unboundSubject(subject, productBindings), null);
    return accesses.map(
      (access, i) =>
        !!hostReads[i] && (ownCells?.[i] ?? true) && !hidesBoundDraft(subject, access) && scopeAllows(access, subject.entityType, action),
    );
  }
  const decisions = getDecisionsForAccesses(policyMatrix, accesses.map(toEngineAccess), subject, {
    visitorViews,
    productBindings,
  });
  return decisions.map((can, i) => {
    const access = accesses[i];
    return can[action] && access !== undefined && scopeAllows(access, subject.entityType, action);
  });
};

/**
 * The request-path check. A bound row is decided through `host`, its host row as the caller loaded it
 * (`findBoundHosts`): read where the host reads, and any other action where the host reads and the bound type's cell
 * allows it. A host that is missing, another row than the one the subject names or homed elsewhere denies, and a draft
 * host or bound row decides as the engine's draft rule says. @see cella/docs/PERMISSIONS.md
 */
export const checkAccess = <T extends AccessMembership>(
  access: Access<T>,
  action: EntityActionType,
  subject: SubjectForPermission,
  host: SubjectForPermission | null = null,
): PermissionResult<T> => decide(undefined, access, action, subject, host);

/** Whether the actor may hand out a role on a channel under the configured policies: `mayGrantRole`'s rule. */
export const checkRoleGrant = <T extends AccessMembership>(access: Access<T>, grant: RoleGrant): boolean => {
  const engineAccess = toEngineAccess(access);
  const options = accessOptions(engineAccess, undefined);
  const allows = (memberships: T[]) => getAllDecisions(policyMatrix, memberships, grant.subject, options).can[grant.action];
  return mayGrantRole(engineAccess.memberships, grant, allows, options);
};

/**
 * One actor, many rows (bulk splits and list reads), in one engine pass. A bound row is decided as `checkAccess` decides
 * it, through its host in `hosts`, keyed by host id: a bound row whose host is absent is refused.
 * @returns Keyed by subject id, or `_idx:<position>` for a subject without one.
 */
export const checkAccessBatch = <T extends AccessMembership>(
  access: Access<T>,
  action: EntityActionType,
  subjects: SubjectForPermission[],
  hosts: ReadonlyMap<string, SubjectForPermission> = new Map(),
): Map<string, PermissionResult<T>> => decideBatch(undefined, access, action, subjects, hosts);

/**
 * Many actors, one row: stream fan-out and notifications. A bound row is decided as `checkAccess` decides it, through
 * `host`. An access whose memberships the engine cannot read is denied alone.
 * @returns Whether each access may take the action, in their order. @see resolve-access.ts
 */
export const checkAccessFanout = (
  accesses: Access[],
  action: EntityActionType,
  subject: SubjectForPermission,
  host: SubjectForPermission | null = null,
): boolean[] => decideFanout(undefined, accesses, action, subject, host);

/** Test-only, through `shared/testing/policies`: the three checks under bindings of a test's own, where the app declares none. */
export const checksUnderBindings = (productBindings: readonly ProductBinding[]) => ({
  checkAccess: <T extends AccessMembership>(
    access: Access<T>,
    action: EntityActionType,
    subject: SubjectForPermission,
    host: SubjectForPermission | null = null,
  ): PermissionResult<T> => decide(productBindings, access, action, subject, host),
  checkAccessBatch: <T extends AccessMembership>(
    access: Access<T>,
    action: EntityActionType,
    subjects: SubjectForPermission[],
    hosts: ReadonlyMap<string, SubjectForPermission> = new Map(),
  ): Map<string, PermissionResult<T>> => decideBatch(productBindings, access, action, subjects, hosts),
  checkAccessFanout: (
    accesses: Access[],
    action: EntityActionType,
    subject: SubjectForPermission,
    host: SubjectForPermission | null = null,
  ): boolean[] => decideFanout(productBindings, accesses, action, subject, host),
});
