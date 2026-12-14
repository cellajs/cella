// review:unreviewed

import type { EntityActionType, EntityType, ProductEntityType } from '../../types.ts';
import { createEntityHierarchy, createRoleRegistry } from '../config-builder/entity-hierarchy.ts';
import type { PermissionCheckOptions } from '../permissions/engine/types.ts';
import type { Binding, HierarchyOverrides, PolicyCallback, PolicyCellInput, PolicyMatrix, RowToCheck } from '../permissions/index.ts';
import { configurePolicyMatrix } from '../permissions/policy-matrix.ts';
import { objectEntries } from '../utils/object-keys.ts';

// A four-level channel hierarchy independent of any app config; path, home, counter and permission suites share it.
export type DeepChannelType = 'organization' | 'course' | 'courseSection' | 'project';
export type DeepNullableAncestor = 'project' | 'courseSection' | 'course';
export type DeepProductType = 'item' | 'task';
export type DeepEntityType = 'user' | DeepChannelType | DeepProductType;

export const deepRoles = createRoleRegistry(['admin', 'member', 'staff', 'student', 'owner', 'follower'] as const);
export type DeepRole = (typeof deepRoles.all)[number];

/** The roles each channel level of the deep hierarchy declares. */
export const deepChannelRoles = {
  organization: ['admin', 'member'],
  course: ['staff', 'student'],
  courseSection: ['staff', 'student'],
  project: ['owner', 'follower'],
} as const satisfies Record<DeepChannelType, readonly string[]>;

/** For policy configuration; excludes the auxiliary `task` product. */
export const deepEntityTypes = ['user', 'organization', 'course', 'courseSection', 'project', 'item'] as const;

/** Elevated roles per channel (subtree-wide product grants); `deepHierarchy` declares none. */
export type DeepElevated = { readonly [C in DeepChannelType]?: readonly (typeof deepChannelRoles)[C][number][] };

/** By default `item` attaches at any depth; `task` is a fixed-depth sibling for declared-parent fallback checks. */
export const makeDeepHierarchy = (
  itemNullableAncestors: readonly DeepNullableAncestor[] = ['project', 'courseSection', 'course'],
  elevated: DeepElevated = {},
  projectDrafts = false,
) =>
  createEntityHierarchy(deepRoles)
    .user()
    .organization({ roles: deepChannelRoles.organization, elevated: elevated.organization, broughtAlongRole: 'member' })
    .channel('course', { parent: 'organization', roles: deepChannelRoles.course, elevated: elevated.course })
    .channel('courseSection', { parent: 'course', roles: deepChannelRoles.courseSection, elevated: elevated.courseSection })
    .channel('project', {
      parent: 'courseSection',
      roles: deepChannelRoles.project,
      elevated: elevated.project,
      ...(projectDrafts && { drafts: { prepareRoles: deepChannelRoles.project } }),
    })
    .product('item', { parent: 'project', nullableAncestors: itemNullableAncestors })
    .product('task', { parent: 'project' })
    .build();

/** `item` attaches at any depth. */
export const deepHierarchy = makeDeepHierarchy();

/** `deepHierarchy` with organization admins and course and section staff elevated. */
export const deepElevatedHierarchy = makeDeepHierarchy(undefined, { organization: ['admin'], course: ['staff'], courseSection: ['staff'] });

/** `deepElevatedHierarchy` whose projects can be drafts. */
export const deepDraftHierarchy = makeDeepHierarchy(undefined, { organization: ['admin'], course: ['staff'], courseSection: ['staff'] }, true);

/** `deepHierarchy` with every role elevated: each product grant reaches its channel's whole subtree. */
export const deepSubtreeHierarchy = makeDeepHierarchy(undefined, deepChannelRoles);

export const deepOverrides: PermissionCheckOptions = { hierarchy: deepHierarchy };

type DeepCells = Partial<Record<EntityActionType, PolicyCellInput>>;

/** What the callback of `configureDeepPolicies` receives. */
export interface DeepPolicyConfiguration {
  entityType: (typeof deepEntityTypes)[number];
  channels: Record<DeepChannelType, Record<DeepRole, (cells: DeepCells) => void>>;
}

// The permission engine is typed by the app's entities and roles: the helpers below cast the deep vocabulary to them.

/** `configurePolicyMatrix` over `deepEntityTypes`, on the deep hierarchy or a variant from `makeDeepHierarchy`. */
export const configureDeepPolicies = (
  callback: (config: DeepPolicyConfiguration) => void,
  overrides: HierarchyOverrides = deepOverrides,
): PolicyMatrix => configurePolicyMatrix(deepEntityTypes as unknown as readonly EntityType[], callback as unknown as PolicyCallback, overrides);

/** A deep product type where an operation takes the app's product type. */
export const deepProductType = (name: DeepProductType): ProductEntityType => name as unknown as ProductEntityType;

export const deepBinding = (channelType: DeepChannelType, channelId: string, role: DeepRole): Binding =>
  ({ channelType, channelId, role }) as unknown as Binding;

export const deepRow = (input: {
  entityType: DeepEntityType;
  id?: string;
  createdBy?: string | null;
  channelIds: Partial<Record<DeepChannelType, string | null>>;
  fields?: Record<string, unknown>;
}): RowToCheck => ({ ...input }) as unknown as RowToCheck;

/** One policy row of `entityType` per channel level and role; an action `cellsFor` omits denies. */
export const deepItemPolicies = (
  cellsFor: (channelType: DeepChannelType, role: string) => DeepCells,
  overrides: HierarchyOverrides = deepOverrides,
  entityType: 'item' | 'user' = 'item',
): PolicyMatrix =>
  configureDeepPolicies(({ entityType: policyType, channels }) => {
    if (policyType !== entityType) return;
    for (const [channelType, roles] of objectEntries(deepChannelRoles)) {
      for (const role of roles) channels[channelType]?.[role]?.(cellsFor(channelType, role));
    }
  }, overrides);

/** One read cell per channel level and role; `readValue` decides each cell. */
export const deepReadPolicies = (
  readValue: (channelType: DeepChannelType, role: string) => PolicyCellInput,
  overrides: HierarchyOverrides = deepOverrides,
  entityType: 'item' | 'user' = 'item',
): PolicyMatrix => deepItemPolicies((channelType, role) => ({ read: readValue(channelType, role) }), overrides, entityType);
