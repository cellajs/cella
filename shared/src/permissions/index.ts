export { accessScopes, policyMatrix, publicReadGrants, visitorViews } from '../../config/permissions-config.ts';
export type { AccessScope, AccessScopedEntityType } from './access-scopes.ts';
export { allActionsAllowed } from './action-helpers.ts';
export { archiveVeto } from './archive-veto.ts';
export { bindingOf, boundHostIdOf, isBoundRow } from './bound-rows.ts';
export { buildPeopleSubject, buildSubject, buildSubjectFromEntity } from './build-subject.ts';
export {
  type Access,
  checkAccess,
  checkAccessBatch,
  checkAccessFanout,
  checkRoleGrant,
  type PermissionResult,
  scopeAllows,
} from './check-access.ts';
export { buildPolicyIndex, type PolicyIndex } from './engine/check.ts';
export { type HierarchyOverrides, resolveHierarchy } from './engine/resolve-hierarchy.ts';
export { mayGrantRole, type RoleGrant } from './engine/role-grant.ts';
export type { AccessMembership, AncestorChannelIds, ChannelIdColumns, SubjectForPermission } from './engine/types.ts';
export { MissingAncestorError } from './missing-ancestor-error.ts';
export type { PermissionsConfigResult } from './policy-matrix.ts';
// `configurePolicyMatrix`, `getAllDecisions` and `checksUnderBindings` are test-only; they live at `shared/testing/policies`, not on this barrel.
export { configurePermissions, getEntityPolicies } from './policy-matrix.ts';
export type { PublicReadGrants } from './public-read.ts';
export type { RowConditionName } from './row-conditions.ts';
export { isRowCondition } from './row-conditions.ts';
export type { PolicyCallback, PolicyCell, PolicyCellInput, PolicyMatrix } from './types.ts';
export { validateAncestorScope } from './validate-ancestor-scope.ts';
export type { VisitorViews } from './visitor-views.ts';
