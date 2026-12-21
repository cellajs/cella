// review:unreviewed

import type { EntityActionType } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import type { EntityHierarchy } from '../config-builder/entity-hierarchy.ts';
import { deriveAccessScopes } from '../permissions/access-scopes.ts';
import type { PermissionRules } from '../permissions/engine/types.ts';
import type { PolicyCellInput, PolicyEntry, PolicyMatrix, VisitorViews } from '../permissions/types.ts';
import { recordFromKeys } from '../utils/object-keys.ts';

/** One role's cells as a test writes them: an action left out denies. */
export type TestCells = Partial<Record<EntityActionType, PolicyCellInput>>;

/**
 * One role's entry of a policy matrix written as data, which `configurePermissions` never checks: the engine decides on any cells.
 * Cast: a fixture's channel types and roles are not the app's.
 */
export const policyEntry = (channelType: string, role: string, cells: TestCells): PolicyEntry =>
  ({ channelType, role, permissions: recordFromKeys(appConfig.entityActions, (action) => cells[action] ?? 0) }) as PolicyEntry;

/** Rules over a matrix written as data: no product binding, and the access scopes the matrix derives. */
export const rulesOf = (hierarchy: EntityHierarchy, policyMatrix: PolicyMatrix, visitorViews: VisitorViews = {}): PermissionRules => ({
  hierarchy,
  policyMatrix,
  visitorViews,
  productBindings: [],
  accessScopes: deriveAccessScopes(policyMatrix),
});
