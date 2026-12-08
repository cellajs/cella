export { accessScopes, policyMatrix, visitorViews } from '../../config/permissions-config.ts';
export type { AccessScope, AccessScopedEntityType } from './access-scopes.ts';
export { allActionsAllowed } from './action-helpers.ts';
export { archiveCloses } from './archive-closes.ts';
export { boundHostIdOf, isBoundRow, productBindingOf } from './bound-rows.ts';
export {
  type Access,
  channelReadGrants,
  checkAccess,
  checkAccessPerActor,
  checkAccessPerRow,
  checkRoleAssignment,
  type PermissionResult,
  readGrants,
  scopeAllows,
} from './check-access.ts';
export { buildPolicyIndex, type ChannelReadGrants, type Grant, type PolicyIndex, readsWholeChannel } from './engine/check.ts';
export { type HierarchyOverrides, resolveHierarchy } from './engine/resolve-hierarchy.ts';
export { mayAssignRole, type RoleAssignment } from './engine/role-assignment.ts';
export type { AncestorChannelIds, Binding, ChannelIdColumns, RowToCheck } from './engine/types.ts';
export { MissingAncestorError } from './missing-ancestor-error.ts';
export type { PermissionsConfigResult } from './policy-matrix.ts';
// `configurePolicyMatrix`, `getAllDecisions`, `readGrantsOf`, `channelReadGrantsOf` and `checksUnderBindings` are test-only; they live at `shared/testing/policies`, not on this barrel.
export { configurePermissions, getEntityPolicies } from './policy-matrix.ts';
export type { RowConditionName } from './row-conditions.ts';
export { isRowCondition } from './row-conditions.ts';
export { peopleToCheck, rowToCheck, rowToCheckFrom } from './row-to-check.ts';
export type { PolicyCallback, PolicyCell, PolicyCellInput, PolicyMatrix } from './types.ts';
export { validateAncestorIds } from './validate-ancestor-ids.ts';
export type { VisitorViews } from './visitor-views.ts';
