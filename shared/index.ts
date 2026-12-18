// review:reviewed by:flipvanhaaren (2026-12-12, 82c68e7f)

import { hierarchy } from './config/config.default.ts';

export { hierarchy, roles } from './config/config.default.ts';
export { appConfig, originEnvName, syncAwayMarginDays, withConfiguredDevPorts } from './src/config-builder/app-config.ts';
export { appBackendServicePaths, servicePaths } from './src/config-builder/service-paths.ts';
export type { AppServiceConfig, ConfigMode } from './src/config-builder/types.ts';
export { type ConfigSwitch, isAuthMethodEnabled, isSwitchOn } from './src/config-switch.ts';

export const { isChannel, isProduct } = hierarchy;

export type { EntityHierarchy } from './src/config-builder/entity-hierarchy.ts';
export {
  createEntityHierarchy,
  createRoleRegistry,
} from './src/config-builder/entity-hierarchy.ts';

export { entityIdColumnKey, entityIdColumnName } from './src/config-builder/entity-id-column.ts';
export { pathHomeId } from './src/config-builder/row-path.ts';
export type { CompanyAddress, RestrictionCap, TenantKind, TenantKindConfig } from './src/config-builder/types.ts';
export { tenantKindValues } from './src/config-builder/types.ts';
export { nonEmpty } from './src/config-builder/utils.ts';
export { menuNestedTypes, menuParentType } from './src/menu-parent.ts';
export type {
  Binding,
  ChannelIdColumns,
  ChannelReadGrants,
  CheckableRow,
  Grant,
  HierarchyOverrides,
  PolicyCellInput,
  PolicyIndex,
  PolicyMatrix,
  RowConditionName,
  RowToCheck,
  VisitorViews,
} from './src/permissions/index.ts';
export {
  type Access,
  type AccessScope,
  type AccessScopedEntityType,
  accessScopes,
  archiveCloses,
  boundHostIdOf,
  buildPolicyIndex,
  channelReadGrants,
  checkAccess,
  checkAccessPerActor,
  checkAccessPerRow,
  checkRoleAssignment,
  isBoundRow,
  MissingAncestorError,
  mayAssignRole,
  peopleToCheck,
  policyMatrix,
  productBindingOf,
  type RoleAssignment,
  readGrants,
  readsWholeChannel,
  resolveHierarchy,
  rowToCheck,
  rowToCheckFrom,
  scopeAllows,
  visitorViews,
} from './src/permissions/index.ts';
export { isUnpublishedDraft } from './src/published-rows.ts';
export { isSeenTracked, seenGroupingChannelTypes } from './src/sync/seen-tracked.ts';
export { seenBatchMax, seenWindowMs } from './src/sync/seen-window.ts';
export { recordFromKeys } from './src/utils/object-keys.ts';
export { toColumnName, toTableName } from './src/utils/schema-naming.ts';
export type {
  ActivityAction,
  ActivityVerb,
  AncestorChannelType,
  ChangeEventType,
  ChannelEntityType,
  ChannelTypeBelowOrganization,
  EntityActionType,
  EntityIdColumnKey,
  EntityIdColumns,
  EntityRole,
  EntityType,
  FederationKey,
  HomeChannelType,
  Language,
  MenuSection,
  NullableAncestorType,
  OrganizationFlags,
  OrganizationRole,
  OrganizationSetupConfig,
  ProductEntityType,
  ResourceType,
  SeenTrackedProductType,
  SeqRange,
  Severity,
  Theme,
  TokenKind,
  UploadTemplateId,
  UserFlags,
  YjsDocKey,
  YjsDocRef,
} from './types.ts';
export { actionToVerb, activityActions, changeEventTypes, isFederationKey, menuSections, severityLevels } from './types.ts';

// Runs the config checks that need the policy matrix in every program that imports `shared`.
import './src/config-builder/config-validation.ts';
