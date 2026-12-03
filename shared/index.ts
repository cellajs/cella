import { hierarchy } from './config/config.default.ts';

export { hierarchy, roles } from './config/config.default.ts';
export { appConfig, originEnvName, syncAwayMarginDays, withConfiguredDevPorts } from './src/config-builder/app-config.ts';
export { type ConfigSwitch, isStrategyEnabled, isSwitchOn } from './src/config-builder/config-switch.ts';
export { appWorkerPaths, authPath, servicePaths } from './src/config-builder/service-paths.ts';
export type { AppServiceConfig, ConfigMode } from './src/config-builder/types.ts';

// The app singleton's own arrow fields, so binding survives destructuring. Test mocks replacing
// `hierarchy` must override these from the same synthetic instance.
export const { isChannel, isProduct } = hierarchy;

export { isChannelHideable } from './src/channel-hideable.ts';
export type { EntityHierarchy, ResolvedAncestor } from './src/config-builder/entity-hierarchy.ts';
export {
  createEntityHierarchy,
  createRoleRegistry,
} from './src/config-builder/entity-hierarchy.ts';
// Home attribution and paths are instance methods on EntityHierarchy; only the naming rule and
// the pure path-string helpers are free exports.
export { entityIdColumnKey, entityIdColumnName } from './src/config-builder/entity-id-column.ts';
export { pathHomeId, pathSegments, pathStartsWith } from './src/config-builder/row-path.ts';
export type {
  CompanyAddress,
  FederationConfig,
  NavigationConfig,
  RequiredConfig,
  RestrictionCap,
  S3Config,
  S3ConfigInput,
  TenantKind,
  TenantKindConfig,
} from './src/config-builder/types.ts';
export { tenantKindValues } from './src/config-builder/types.ts';
export { nonEmpty, recordFromKeys, typedEntries } from './src/config-builder/utils.ts';
export type {
  AccessMembership,
  AncestorChannelIds,
  ChannelIdColumns,
  HierarchyOverrides,
  PolicyCell,
  PolicyCellInput,
  PolicyMatrix,
  PublicReadGrants,
  RowConditionName,
  SubjectForPermission,
} from './src/permissions/index.ts';
export {
  type Access,
  type AccessScope,
  type AccessScopedEntityType,
  accessScopes,
  allActionsAllowed,
  archiveVeto,
  bindingOf,
  boundHostIdOf,
  buildPeopleSubject,
  buildSubject,
  buildSubjectFromEntity,
  checkAccess,
  checkAccessBatch,
  checkAccessBatchWithHosts,
  checkAccessFanout,
  checkBoundAccess,
  checkBoundAccessFanout,
  checkRoleGrant,
  getAllDecisions,
  getEntityPolicies,
  getPolicyPermissions,
  isBoundRow,
  isRowCondition,
  MissingAncestorError,
  mayGrantRole,
  type PermissionResult,
  policyMatrix,
  publicReadGrants,
  type RoleGrant,
  resolveHierarchy,
  scopeAllows,
  validateAncestorScope,
} from './src/permissions/index.ts';
export { draftVisibleTo, isUnpublishedDraft } from './src/published-rows.ts';
export { isSeenTracked, seenGroupingChannelTypes } from './src/seen-tracked.ts';
export { seenBatchMax, seenWindowMs } from './src/seen-window.ts';
export { toColumnName, toTableName } from './src/utils/schema-naming.ts';
export type {
  ActivityAction,
  ActivityVerb,
  AncestorChannelType,
  ChannelEntityType,
  EnabledOAuthProvider,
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
  TrackedEventType,
  UploadTemplateId,
  UserFlags,
  YjsDocKey,
  YjsDocScope,
} from './types.ts';
export { actionToVerb, activityActions, menuSections, severityLevels, trackedEventTypes } from './types.ts';

// Side-effect import: the config checks that need the policy matrix run in every program that imports `shared`.
import './src/config-builder/config-validation.ts';
