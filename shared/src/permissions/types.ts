// review:unreviewed

import type { ChannelEntityType, ChannelRoleOf, EntityActionType, EntityRole, EntityType } from '../../types.ts';
import type { participantRole } from '../config-builder/entity-hierarchy.ts';
import type { RowConditionName } from './row-conditions.ts';

/** Typed as the full `RowConditionName` union the name-keyed switches cover, though `'shared'` is never a cell. */
export type PolicyCell = 0 | 1 | RowConditionName;

/** `'shared'` is excluded: a visitor view is declared per entity type, never as a cell. */
export type PolicyCellInput = Exclude<PolicyCell, 'shared'>;

export type EntityActionPermissions = Record<EntityActionType, PolicyCell>;

export interface PolicyEntry {
  channelType: ChannelEntityType;
  role: EntityRole;
  permissions: EntityActionPermissions;
}

export type EntityPolicies = PolicyEntry[];

/** Channel and product entities have policies, and `user`, whose `read` decides whom a role sees. */
export type PolicyMatrix = Partial<Record<EntityType, EntityPolicies>>;

/** Product types where a share opens one row, to a visitor who presents its link code and to no one else. */
export type VisitorViews = Partial<Record<EntityType, true>>;

/** An omitted action denies: a policy lists only what it grants. */
export type PolicySetter = (permissions: Partial<Record<EntityActionType, PolicyCellInput>>) => void;

/** Each channel keyed by the roles the hierarchy declares for it but `participant`: a row for another role fails to compile. */
export type ChannelPolicyBuilder = { [C in ChannelEntityType]: Record<Exclude<ChannelRoleOf<C>, typeof participantRole>, PolicySetter> };

/** Passed to the policy callback once per entity type. */
export interface PolicyConfiguration {
  entityType: EntityType;
  channels: ChannelPolicyBuilder;
  /**
   * Call at most once, on a product type: a visitor who presents a shared row's link code reads that row.
   * The type's table spreads `shareColumns`, and its rows take `~share`.
   */
  visitorView: () => void;
}

export type PolicyCallback = (config: PolicyConfiguration) => void;
