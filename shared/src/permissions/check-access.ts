// review:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';
import { accessScopes, policyMatrix, visitorViews } from '../../config/permissions-config.ts';
import type { ChannelEntityType, EntityActionType, EntityType } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import {
  type ChannelReadGrants,
  channelReadGrantsOf,
  type Grant,
  getDecision,
  getDecisionsForAccesses,
  getDecisionsPerRow,
  type OrganizationBinding,
  readGrantsOf,
  scopesAllow,
} from './engine/check.ts';
import { mayAssignRole, type RoleAssignment } from './engine/role-assignment.ts';
import type { Access, Binding, PermissionRules, RowToCheck } from './engine/types.ts';

/** The app's rules: every check below passes them to the engine, and a test passes rules of its own. */
export const appRules: PermissionRules = { hierarchy, policyMatrix, visitorViews, productBindings: appConfig.productBindings, accessScopes };

/**
 * `scopes` of an API key or access token narrow what its actor's grants allow, never widen it; null (a session) passes.
 */
export const scopeAllows = (access: Access, entityType: EntityType, action: EntityActionType): boolean =>
  scopesAllow(appRules, access, entityType, action);

export interface PermissionResult<T extends Binding = Binding> {
  allowed: boolean;
  membership: T | null;
}

/**
 * A bound row is readable where `host` is, and takes another action only where the bound type's cell allows it too.
 * A `host` that is missing, not the named row or homed elsewhere denies; drafts follow the draft rule.
 * @see cella/docs/PERMISSIONS.md
 */
export const checkAccess = <T extends Binding>(
  access: Access<T>,
  action: EntityActionType,
  row: RowToCheck,
  host: RowToCheck | null = null,
): PermissionResult<T> => {
  const { can, membership } = getDecision(appRules, access, row, host);
  return { allowed: can[action], membership };
};

/**
 * What the access reads of a product type or `user` in one organization, as grants a list turns into SQL.
 * None when its access scopes leave out `<type>:read`.
 */
export const readGrants = (access: Access<OrganizationBinding>, entityType: EntityType, organizationId: string): Grant[] =>
  readGrantsOf(appRules, access, entityType, organizationId);

/** What the access reads of `channelType` channels; none when its access scopes leave out `<type>:read`. */
export const channelReadGrants = (access: Access, channelType: ChannelEntityType): ChannelReadGrants =>
  channelReadGrantsOf(appRules, access, channelType);

/** Whether the actor may hand out a role on a channel under the configured policies: `mayAssignRole`'s rule. */
export const checkRoleAssignment = (access: Access, assignment: RoleAssignment): boolean => mayAssignRole(appRules, access, assignment);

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
): Map<string, PermissionResult<T>> => {
  const decisions = getDecisionsPerRow(appRules, access, rows, hosts);
  return new Map(decisions.map(({ can, membership }, i) => [rows[i].id ?? `_idx:${i}`, { allowed: can[action], membership }]));
};

/**
 * Many actors, one row (bound rows decide as in `checkAccess`); an access with unreadable bindings is denied alone.
 * @returns Whether each access may take the action, in their order.
 */
export const checkAccessPerActor = (accesses: Access[], action: EntityActionType, row: RowToCheck, host: RowToCheck | null = null): boolean[] =>
  getDecisionsForAccesses(appRules, accesses, row, host).map((can) => can[action]);
