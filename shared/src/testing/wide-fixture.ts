// review:reviewed

import type { EntityType } from '../../types.ts';
import { createEntityHierarchy, createRoleRegistry, type EntityHierarchy } from '../config-builder/entity-hierarchy.ts';
import { type Binding, configurePermissions, type PermissionRules, type PolicyCallback, type RowToCheck } from '../permissions/index.ts';
import type { TestCells } from './policies.ts';

// Typed independently of any app config: tests that use these names compile in apps whose config lacks them.
export type WideChannelType = 'organization' | 'workspace' | 'project';
export type WideProductType = 'task' | 'label' | 'attachment';
export type WideEntityType = 'user' | WideChannelType | WideProductType;
export type WideRole = 'admin' | 'member' | 'guest';

export const wideRoles = createRoleRegistry(['admin', 'member', 'guest', 'participant'] as const);

/** Elevated roles per channel (subtree-wide product grants); `wideHierarchy` declares none. */
export interface WideElevated {
  organization?: readonly ('admin' | 'member')[];
  workspace?: readonly WideRole[];
  project?: readonly WideRole[];
}

/** Sibling channels, deep products and guest roles; a membership below the organization also gives a `participant` one. */
export const makeWideHierarchy = (elevated: WideElevated = {}, projectDrafts = false) =>
  createEntityHierarchy(wideRoles)
    .organization({ roles: ['admin', 'member', 'participant'], elevated: elevated.organization })
    .channel('workspace', { parent: 'organization', roles: ['admin', 'member', 'guest'], elevated: elevated.workspace })
    .channel('project', {
      parent: 'organization',
      roles: ['admin', 'member', 'guest'],
      elevated: elevated.project,
      ...(projectDrafts && { drafts: { prepareRoles: ['admin'] } }),
    })
    .product('task', { parent: 'project' })
    .product('label', { parent: 'project' })
    .product('attachment', { parent: 'project' })
    .build();

export const wideHierarchy = makeWideHierarchy();

/** `wideHierarchy` whose projects can be drafts. */
export const wideDraftHierarchy = makeWideHierarchy({}, true);

export const wideEntityTypes: readonly WideEntityType[] = ['user', 'organization', 'workspace', 'project', 'task', 'label', 'attachment'];

type WideChannelBuilder = Record<WideRole, (cells: TestCells) => void>;

/** What the callback of `configureWidePermissions` receives. */
export interface WidePolicyConfiguration {
  entityType: WideEntityType;
  channels: Record<WideChannelType, WideChannelBuilder>;
  visitorView: () => void;
}

export type WidePolicyCallback = (config: WidePolicyConfiguration) => void;

// The permission engine is typed by the app's entities and roles: the helpers below cast the wide vocabulary to them.

/** The rules `configurePermissions` builds over the wide hierarchy, or over a variant from `makeWideHierarchy` with elevated roles. */
export const configureWidePermissions = (callback: WidePolicyCallback, hierarchy: EntityHierarchy = wideHierarchy): PermissionRules => ({
  ...configurePermissions(wideEntityTypes as readonly EntityType[], callback as unknown as PolicyCallback, hierarchy),
  hierarchy,
});

export const wideBinding = (channelType: WideChannelType, channelId: string, role: WideRole): Binding =>
  ({ channelType, channelId, role }) as unknown as Binding;

export const wideRow = (input: {
  entityType: WideEntityType;
  id?: string;
  createdBy?: string | null;
  channelIds: Partial<Record<WideChannelType, string | null>>;
  fields?: Record<string, unknown>;
}): RowToCheck => ({ createdBy: null, ...input }) as RowToCheck;
