export { accessScopes, policyMatrix, visitorViews } from '../../config/permissions-config.ts';
export type { AccessScope, AccessScopedEntityType } from './access-scopes.ts';
export { allActionsAllowed } from './action-helpers.ts';
export { archiveCloses } from './archive-closes.ts';
export { bindingOf, boundHostIdOf, isBoundRow } from './bound-rows.ts';
export { buildPeopleSubject, buildSubject, buildSubjectFromEntity } from './build-subject.ts';
export {
  type Access,
  checkAccess,
  checkAccessPerActor,
  checkAccessPerRow,
  checkRoleAssignment,
  type PermissionResult,
  scopeAllows,
} from './check-access.ts';
export { buildPolicyIndex, type Grant, grantsOf, type PolicyIndex } from './engine/check.ts';
export { type HierarchyOverrides, resolveHierarchy } from './engine/resolve-hierarchy.ts';
export { mayAssignRole, type RoleAssignment } from './engine/role-assignment.ts';
export type { AccessMembership, AncestorChannelIds, ChannelIdColumns, SubjectForPermission } from './engine/types.ts';
export { MissingAncestorError } from './missing-ancestor-error.ts';
export type { PermissionsConfigResult } from './policy-matrix.ts';
// `configurePolicyMatrix`, `getAllDecisions` and `checksUnderBindings` are test-only; they live at `shared/testing/policies`, not on this barrel.
export { configurePermissions, getEntityPolicies } from './policy-matrix.ts';
export type { RowConditionName } from './row-conditions.ts';
export { isRowCondition } from './row-conditions.ts';
export type { PolicyCallback, PolicyCell, PolicyCellInput, PolicyMatrix } from './types.ts';
export { validateAncestorIds } from './validate-ancestor-ids.ts';
export type { VisitorViews } from './visitor-views.ts';
