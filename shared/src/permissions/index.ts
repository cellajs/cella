// review:unreviewed

export { accessScopes, policyMatrix, visitorViews } from '../../config/permissions-config.ts';
export type { AccessScope, AccessScopedEntityType } from './access-scopes.ts';
export { isBlockedByArchive } from './blocked-by-archive.ts';
// Off this barrel: the engine's checks, which take their rules as a value. A test imports them from `engine/`.
export {
  channelReadGrants,
  checkAccess,
  checkAccessPerActor,
  checkAccessPerRow,
  checkRoleAssignment,
  readGrants,
  scopeAllows,
  sessionAccess,
} from './check-access.ts';
export { buildPolicyIndex, type ChannelReadGrants, type Grant, type PolicyIndex, readsWholeChannel } from './engine/check.ts';
export { resolveHierarchy } from './engine/resolve-hierarchy.ts';
export type { RoleAssignment } from './engine/role-assignment.ts';
export type { Access, Binding, ChannelIdColumns, PermissionRules, RowToCheck } from './engine/types.ts';
export { MissingAncestorError } from './missing-ancestor-error.ts';
export { configurePermissions, type PermissionsConfigResult } from './policy-matrix.ts';
export type { RowConditionName } from './row-conditions.ts';
export { type AncestorIdColumns, type CheckableRow, peopleToCheck, rowToCheck, rowToCheckFrom } from './row-to-check.ts';
export type { PolicyCallback, PolicyCellInput, PolicyMatrix, VisitorViews } from './types.ts';
