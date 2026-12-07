import type { ChannelEntityType, EntityRole, EntityType } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import { recordFromKeys } from '../config-builder/utils.ts';
import { type AccessScopes, deriveAccessScopes } from './access-scopes.ts';
import { buildPolicyIndex } from './engine/check.ts';
import { type HierarchyOverrides, type ResolvedHierarchy, resolveHierarchy } from './engine/resolve-hierarchy.ts';
import { isRowCondition } from './row-conditions.ts';
import type {
  ChannelPolicyBuilder,
  EntityPolicies,
  PolicyCallback,
  PolicyCell,
  PolicyConfiguration,
  PolicyEntry,
  PolicyMatrix,
  PolicySetter,
} from './types.ts';
import type { VisitorViews } from './visitor-views.ts';

const createChannelPolicyBuilder = (entityType: EntityType, channelType: ChannelEntityType, roles: readonly EntityRole[], entries: PolicyEntry[]) => {
  const builder: Record<string, PolicySetter> = {};

  for (const role of roles) {
    builder[role] = (permissions) => {
      if (entries.some((entry) => entry.channelType === channelType && entry.role === role)) {
        throw new Error(
          `[Permission] "${channelType}.${role}" is set twice on '${entityType}'. Set each channel role once, with all its actions in one call.`,
        );
      }
      // Expand to a full record so the engine always reads an explicit value; an omitted action
      // defaults to 0 (denied).
      const fullPermissions = recordFromKeys(appConfig.entityActions, (action) => {
        const value = permissions[action] ?? 0;
        // A row-conditioned create is invalid because its absent row cannot satisfy the condition.
        if (action === 'create' && isRowCondition(value)) {
          throw new Error(
            `[Permission] "${channelType}.${role}" uses a row condition ('${value}') on 'create', ` +
              'which can never match: the row does not exist yet. Use 1 or 0 for create.',
          );
        }
        // People are only seen or not: what a role may change about a person is decided elsewhere.
        if (entityType === 'user' && value !== 0 && (action !== 'read' || value !== 1)) {
          throw new Error(
            `[Permission] "${channelType}.${role}" sets ${action}: ${JSON.stringify(value)} on 'user', which takes only read: 1. ` +
              'A role either reads the people of its channel or it does not.',
          );
        }
        return value;
      });
      entries.push({ channelType, role, permissions: fullPermissions });
    };
  }

  return builder;
};

/** A cell's reach for the order checks: a row condition opens more than 0 and less than 1. */
export const cellReach = (cell: PolicyCell): number => (cell === 1 ? 2 : isRowCondition(cell) ? 1 : 0);

/**
 * Refuses, per channel, a role order the matrix contradicts: the order is the rank that grants and the least-role
 * fallbacks read. Elevated roles come first, a later role holds no channel or `user` cell an earlier one lacks, and the
 * last role, which every inviter may hand out and unasked paths give, holds no cell of any type another role lacks.
 */
const assertRoleOrder = (entityTypes: readonly EntityType[], policies: PolicyMatrix, { hierarchy, channelEntityTypes }: ResolvedHierarchy) => {
  for (const channelType of channelEntityTypes) {
    const roles = hierarchy.getRoles(channelType);
    const isElevated = (role: string) => hierarchy.elevatedGrants.has(`${channelType}:${role}`);
    const firstPlain = roles.findIndex((role) => !isElevated(role));
    const lateElevated = firstPlain < 0 ? undefined : roles.slice(firstPlain).find(isElevated);
    if (lateElevated) {
      throw new Error(
        `[Permission] "${channelType}.${lateElevated}" is elevated but declared after "${channelType}.${roles[firstPlain]}", which is not. ` +
          "Declare a channel's roles most to least privileged, the elevated ones first.",
      );
    }

    for (const entityType of entityTypes) {
      const index = buildPolicyIndex(policies, entityType);
      const ordered = entityType === 'user' || hierarchy.isChannel(entityType);
      roles.forEach((later, position) => {
        const isLast = position === roles.length - 1;
        if (!ordered && !isLast) return;
        for (const earlier of roles.slice(0, position)) {
          for (const action of appConfig.entityActions) {
            const held = index.get(`${channelType}:${later}`)?.[action] ?? 0;
            if (cellReach(held) <= cellReach(index.get(`${channelType}:${earlier}`)?.[action] ?? 0)) continue;
            const cell = `${action}: ${JSON.stringify(held)} on '${entityType}'`;
            throw new Error(
              ordered
                ? `[Permission] "${channelType}.${later}" holds ${cell}, which "${channelType}.${earlier}", declared before it, lacks. ` +
                    'Roles are declared most to least privileged: reorder them, or give the earlier role the cell.'
                : `[Permission] "${channelType}.${later}" is the channel's least role, which every inviter may hand out, and holds ${cell}, ` +
                    `which "${channelType}.${earlier}" lacks. Give the cell to every role of the channel, or take it from the least one.`,
            );
          }
        }
      });
    }
  }
};

/**
 * Refuses an `update` or `delete` cell held by a role that is not elevated on a channel type below its own channel:
 * managing a channel from above hands out every role of it, which only an elevated role may.
 */
const assertParentManagersElevated = (entityTypes: readonly EntityType[], policies: PolicyMatrix, { hierarchy }: ResolvedHierarchy) => {
  for (const entityType of entityTypes) {
    if (!hierarchy.isChannel(entityType)) continue;
    const index = buildPolicyIndex(policies, entityType);
    for (const channelType of hierarchy.getOrderedAncestors(entityType)) {
      for (const role of hierarchy.getRoles(channelType)) {
        if (hierarchy.elevatedGrants.has(`${channelType}:${role}`)) continue;
        const cells = index.get(`${channelType}:${role}`);
        const action = cells && (['update', 'delete'] as const).find((managing) => cells[managing] !== 0);
        if (!cells || !action) continue;
        throw new Error(
          `[Permission] "${channelType}.${role}" holds ${action}: ${JSON.stringify(cells[action])} on '${entityType}', a channel below its own, ` +
            `and is not elevated. Managing a channel from above hands out every role of it: elevate the role, or give the cell to a role of '${entityType}'.`,
        );
      }
    }
  }
};

export interface PermissionsConfigResult {
  policyMatrix: PolicyMatrix;
  visitorViews: VisitorViews;
  /** Derived from the matrix: the access scope vocabulary for API keys and access tokens. @see access-scopes.ts */
  accessScopes: AccessScopes;
}

/**
 * Builds the policy matrix, the visitor views and the access scopes from the app's callback, which runs once per
 * channel and product type and once for `user`; an omitted action denies. @see visitor-views.ts
 * @throws Error for a channel role set twice on one type, a `user` cell other than `read: 1`, a visitor view on anything
 * but a product type, a role order the cells contradict, an `update` or `delete` cell a role that is not elevated holds on
 * a channel below its own, and when the callback throws for `user`.
 */
export const configurePermissions = (
  entityTypes: readonly EntityType[],
  callback: PolicyCallback,
  overrides?: HierarchyOverrides,
): PermissionsConfigResult => {
  const policies: PolicyMatrix = {};
  const visitorViews: VisitorViews = {};

  const resolved = resolveHierarchy(overrides);
  const { channelEntityTypes, getRoles } = resolved;

  for (const entityType of entityTypes) {
    const entries: PolicyEntry[] = [];
    // Cast: each channel's builder holds the roles the hierarchy declares for it, a pairing `recordFromKeys` cannot follow.
    const channels = recordFromKeys(channelEntityTypes, (channelType) =>
      createChannelPolicyBuilder(entityType, channelType, getRoles(channelType), entries),
    ) as ChannelPolicyBuilder;

    const config: PolicyConfiguration = {
      entityType,
      channels,
      visitorView: () => {
        if (entityType === 'user' || channelEntityTypes.some((type) => type === entityType)) {
          throw new Error(`[Permission] visitorView() on "${entityType}": a share link opens one product row, never a channel or a person.`);
        }
        if (visitorViews[entityType]) throw new Error(`[Permission] visitorView() called twice for "${entityType}"`);
        visitorViews[entityType] = true;
      },
    };

    try {
      callback(config);
    } catch (error) {
      if (entityType !== 'user') throw error;
      throw new Error(
        '[Permission] The permissions callback threw for "user". Add a `case \'user\'` that grants read to the roles that ' +
          'see people, or none, ahead of a `default` branch that throws.',
        { cause: error },
      );
    }

    if (entries.length > 0) policies[entityType] = entries;
  }
  assertRoleOrder(entityTypes, policies, resolved);
  assertParentManagersElevated(entityTypes, policies, resolved);

  return { policyMatrix: policies, visitorViews, accessScopes: deriveAccessScopes(policies) };
};

/** The policy matrix alone, without visitor views: for tests and callers driving the engine with synthetic policies. */
export const configurePolicyMatrix = (entityTypes: readonly EntityType[], callback: PolicyCallback, overrides?: HierarchyOverrides): PolicyMatrix =>
  configurePermissions(entityTypes, callback, overrides).policyMatrix;

/** Total lookup: an entity type the matrix does not cover yields no entries, which the engine reads as denied. */
export const getEntityPolicies = (policies: PolicyMatrix, entityType: EntityType): EntityPolicies => policies[entityType] ?? [];
