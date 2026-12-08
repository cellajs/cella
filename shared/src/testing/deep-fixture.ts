import type { EntityActionType, EntityType } from '../../types.ts';
import { createEntityHierarchy, createRoleRegistry } from '../config-builder/entity-hierarchy.ts';
import type { PermissionCheckOptions } from '../permissions/engine/types.ts';
import type { HierarchyOverrides, PolicyCellInput, PolicyMatrix } from '../permissions/index.ts';
import { configurePolicyMatrix } from '../permissions/policy-matrix.ts';

// A four-level channel hierarchy independent of any app config; path, home, counter and permission suites share it.
export type DeepChannelType = 'organization' | 'course' | 'courseSection' | 'project';
export type DeepNullableAncestor = 'project' | 'courseSection' | 'course';

export const deepRoles = createRoleRegistry(['admin', 'member', 'staff', 'student', 'owner', 'follower'] as const);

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
    .organization({ roles: deepChannelRoles.organization, elevated: elevated.organization })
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

/** No product binding applies to the deep hierarchy: the app's bindings name the app's types. */
export const deepOverrides: PermissionCheckOptions = { hierarchy: deepHierarchy, productBindings: [] };

type DeepCells = Partial<Record<EntityActionType, PolicyCellInput>>;

/** One policy row of `entityType` per channel level and role; an action `cellsFor` omits denies. */
export const deepItemPolicies = (
  cellsFor: (channelType: DeepChannelType, role: string) => DeepCells,
  overrides: HierarchyOverrides = deepOverrides,
  entityType: 'item' | 'user' = 'item',
): PolicyMatrix =>
  // The matrix builder is typed by the app's entities and roles; the deep vocabulary is cast to them.
  configurePolicyMatrix(
    deepEntityTypes as unknown as readonly EntityType[],
    ({ entityType: policyType, channels }) => {
      if ((policyType as string) !== entityType) return;
      const builders = channels as unknown as Record<DeepChannelType, Record<string, (perms: DeepCells) => void>>;
      for (const [channelType, roles] of Object.entries(deepChannelRoles) as [DeepChannelType, readonly string[]][]) {
        for (const role of roles) builders[channelType]?.[role]?.(cellsFor(channelType, role));
      }
    },
    overrides,
  );

/** One read cell per channel level and role; `readValue` decides each cell. */
export const deepReadPolicies = (
  readValue: (channelType: DeepChannelType, role: string) => PolicyCellInput,
  overrides: HierarchyOverrides = deepOverrides,
  entityType: 'item' | 'user' = 'item',
): PolicyMatrix => deepItemPolicies((channelType, role) => ({ read: readValue(channelType, role) }), overrides, entityType);
