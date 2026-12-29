// review:reviewed by:flipvanhaaren (2026-12-12, 82c68e7f)

export { hierarchy, roles } from './config/config.default.ts';
export { appConfig, syncAwayMarginDays, withConfiguredDevPorts } from './src/config-builder/app-config.ts';
export type { EntityHierarchy } from './src/config-builder/entity-hierarchy.ts';
export {
  createEntityHierarchy,
  createRoleRegistry,
  participantRole,
} from './src/config-builder/entity-hierarchy.ts';
export { entityIdColumnKey, entityIdColumnName } from './src/config-builder/entity-id-column.ts';
export { pathHomeId } from './src/config-builder/path-home-id.ts';
export { servicePaths } from './src/config-builder/service-paths.ts';
export type { AppServiceConfig, CompanyAddress, ConfigMode, RestrictionCap, TenantKind, TenantKindConfig } from './src/config-builder/types.ts';
export { tenantKindValues } from './src/config-builder/types.ts';
export { nonEmpty } from './src/config-builder/utils.ts';
export { type ConfigSwitch, isAuthMethodEnabled, isSwitchOn } from './src/config-switch.ts';
export type {
  AncestorIdColumns,
  Binding,
  ChannelIdColumns,
  ChannelReadGrants,
  CheckableRow,
  Grant,
  PermissionRules,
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
  buildPolicyIndex,
  channelReadGrants,
  checkAccess,
  checkAccessPerActor,
  checkAccessPerRow,
  checkRoleAssignment,
  isBlockedByArchive,
  MissingAncestorError,
  peopleToCheck,
  policyMatrix,
  type RoleAssignment,
  readGrants,
  readsWholeChannel,
  resolveHierarchy,
  rowToCheck,
  rowToCheckFrom,
  scopeAllows,
  sessionAccess,
  visitorViews,
} from './src/permissions/index.ts';
export { isSeenTracked, seenGroupingChannelTypes, seenWindowMs } from './src/sync/seen-tracked.ts';
export { isUnpublishedDraft } from './src/unpublished-draft.ts';
export { recordFromKeys } from './src/utils/object-keys.ts';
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
  UploadTemplateId,
  UserFlags,
  YjsDocKey,
} from './types.ts';
export { actionToVerb, activityActions, changeEventTypes, isFederationKey, menuSections, severityLevels } from './types.ts';
