import type { ChannelEntityType, ChannelRoleOf, EntityActionType, EntityRole, EntityType } from '../../types.ts';
import type { RowConditionName } from './row-conditions.ts';

/**
 * A cell is the config literal verbatim: the `'own'` name is the value, with nothing to
 * normalize. Typed as the full {@link RowConditionName} union because the name-keyed switches
 * close over that vocabulary, though `'public'` and `'shared'` never appear as a cell.
 */
export type PolicyCell = 0 | 1 | RowConditionName;

/** `'public'` and `'shared'` are excluded: public read and a visitor view are declared per entity type, never as a cell. */
export type PolicyCellInput = Exclude<PolicyCell, 'public' | 'shared'>;

export type EntityActionPermissions = Record<EntityActionType, PolicyCell>;

export interface PolicyEntry {
  channelType: ChannelEntityType;
  role: EntityRole;
  permissions: EntityActionPermissions;
}

export type EntityPolicies = PolicyEntry[];

/** Channel and product entities have policies, and `user`, whose `read` decides whom a role sees. */
export type PolicyMatrix = Partial<Record<EntityType, EntityPolicies>>;

/** Permissions are partial: an omitted action denies, so a policy lists only what it grants. */
export type PolicySetter = (permissions: Partial<Record<EntityActionType, PolicyCellInput>>) => void;

/** Each channel keyed by the roles the hierarchy declares for it, so a role the channel lacks fails to compile. */
export type ChannelPolicyBuilder = { [C in ChannelEntityType]: Record<ChannelRoleOf<C>, PolicySetter> };

/** Passed to the policy callback once per entity type. */
export interface PolicyConfiguration {
  entityType: EntityType;
  channels: ChannelPolicyBuilder;
  /** Call at most once per entity type; omitting it leaves the `public` flag dormant. @see public-read.ts */
  publicRead: () => void;
  /**
   * Call at most once per product type: a visitor who presents a row's share code reads that row (`shared`). The type's
   * table spreads `shareColumns`, and its rows take `~share`. @see visitor-views.ts
   */
  visitorView: () => void;
}

export type PolicyCallback = (config: PolicyConfiguration) => void;
