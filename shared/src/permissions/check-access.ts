// review:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';
import { accessScopes, policyMatrix, visitorViews } from '../../config/permissions-config.ts';
import type { ChannelEntityType, EntityActionType, EntityType } from '../../types.ts';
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
export const appRules: PermissionRules = { hierarchy, policyMatrix, visitorViews, accessScopes };

/** A person's access outside a request, read as a session: their `bindings` alone decide, no access scopes narrow them. */
export const sessionAccess = <T extends Binding>(actorId: string, bindings: T[]): Extract<Access<T>, { actorId: string }> => ({
  actorId,
  bindings,
  scopes: null,
});

/** Narrowing check for API key or access token `scopes`; null (a session) passes. */
export const scopeAllows = (access: Access, entityType: EntityType, action: EntityActionType): boolean =>
  scopesAllow(appRules, access, entityType, action);

export interface PermissionResult<T extends Binding = Binding> {
  allowed: boolean;
  membership: T | null;
}

/**
 * Whether the access may take `action` on the row; drafts follow the draft rule.
 * @see cella/docs/PERMISSIONS.md
 */
export const checkAccess = <T extends Binding>(access: Access<T>, action: EntityActionType, row: RowToCheck): PermissionResult<T> => {
  const { can, membership } = getDecision(appRules, access, row);
  return { allowed: can[action], membership };
};

/** Grants for a product type or `user` in one organization; empty when access scopes omit `<type>:read`. */
export const readGrants = (access: Access<OrganizationBinding>, entityType: EntityType, organizationId: string): Grant[] =>
  readGrantsOf(appRules, access, entityType, organizationId);

/** Grants for `channelType` channels; empty when access scopes omit `<type>:read`. */
export const channelReadGrants = (access: Access, channelType: ChannelEntityType): ChannelReadGrants =>
  channelReadGrantsOf(appRules, access, channelType);

/** Whether the actor may hand out a role on a channel under the configured policies: `mayAssignRole`'s rule. */
export const checkRoleAssignment = (access: Access, assignment: RoleAssignment): boolean => mayAssignRole(appRules, access, assignment);

/**
 * One actor, many rows, in one engine pass.
 * @returns Keyed by row id, or `_idx:<position>` for a row without one.
 */
export const checkAccessPerRow = <T extends Binding>(
  access: Access<T>,
  action: EntityActionType,
  rows: RowToCheck[],
): Map<string, PermissionResult<T>> => {
  const decisions = getDecisionsPerRow(appRules, access, rows);
  return new Map(decisions.map(({ can, membership }, i) => [rows[i].id ?? `_idx:${i}`, { allowed: can[action], membership }]));
};

/**
 * Many actors, one row; an access with unreadable bindings is denied alone.
 * @returns Whether each access may take the action, in their order.
 */
export const checkAccessPerActor = (accesses: Access[], action: EntityActionType, row: RowToCheck): boolean[] =>
  getDecisionsForAccesses(appRules, accesses, row).map((can) => can[action]);
