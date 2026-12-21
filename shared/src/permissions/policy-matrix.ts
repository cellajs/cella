// review:unreviewed

import type { ChannelEntityType, EntityRole, EntityType } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import { type EntityHierarchy, participantRole } from '../config-builder/entity-hierarchy.ts';
import { recordFromKeys } from '../utils/object-keys.ts';
import { type AccessScopes, deriveAccessScopes } from './access-scopes.ts';
import { buildPolicyIndex } from './engine/check.ts';
import { type ResolvedHierarchy, resolveHierarchy } from './engine/resolve-hierarchy.ts';
import { isRowCondition } from './row-conditions.ts';
import type {
  ChannelPolicyBuilder,
  PolicyCallback,
  PolicyCell,
  PolicyConfiguration,
  PolicyEntry,
  PolicyMatrix,
  PolicySetter,
  VisitorViews,
} from './types.ts';

const createChannelPolicyBuilder = (entityType: EntityType, channelType: ChannelEntityType, roles: readonly EntityRole[], entries: PolicyEntry[]) => {
  const builder: Record<string, PolicySetter> = {};

  for (const role of roles) {
    builder[role] = (permissions) => {
      if (entries.some((entry) => entry.channelType === channelType && entry.role === role)) {
        throw new Error(
          `[Permission] "${channelType}.${role}" is set twice on '${entityType}'. Set each channel role once, with all its actions in one call.`,
        );
      }
      // The engine reads an explicit value for every action: an omitted action becomes 0 (denied).
      const fullPermissions = recordFromKeys(appConfig.entityActions, (action) => {
        const value = permissions[action] ?? 0;
        if (action === 'create' && isRowCondition(value)) {
          throw new Error(
            `[Permission] "${channelType}.${role}" uses a row condition ('${value}') on 'create', ` +
              'which can never match: the row does not exist yet. Use 1 or 0 for create.',
          );
        }
        // People are only seen or not: the channel's cells and `mayAssignRole` decide who changes a person's role.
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

/** The organization's `participant` setter: the template sets the role's one cell. */
const refuseParticipantRow =
  (entityType: EntityType): PolicySetter =>
  () => {
    throw new Error(
      `[Permission] "organization.${participantRole}" is set on '${entityType}'. The template sets its cells, read on the organization alone: remove the row.`,
    );
  };

/** A cell's reach for the rank checks: a row condition opens more than 0 and less than 1. */
const cellReach = (cell: PolicyCell): number => (cell === 1 ? 2 : isRowCondition(cell) ? 1 : 0);

/**
 * Refuses a role rank the cells contradict: grants and least-role fallbacks read a channel's declaration order as its role rank.
 * Elevated roles come first, and no role holds a channel or `user` cell an earlier one lacks.
 * The last role, which every inviter may hand out, holds no cell of any type another role lacks.
 */
const validateRoleRank = (entityTypes: readonly EntityType[], policies: PolicyMatrix, { hierarchy, channelEntityTypes }: ResolvedHierarchy) => {
  for (const channelType of channelEntityTypes) {
    const roles: readonly string[] = hierarchy.getRoles(channelType);
    const isElevated = (role: string) => hierarchy.elevatedRoles.has(`${channelType}:${role}`);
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
        // A membership below gives `participant` its one cell, read on the organization, whatever the roles above it hold.
        if (later === participantRole || (!ordered && !isLast)) return;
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

/** Only elevated roles hold `update` or `delete` on a channel below their own: managing a channel assigns its roles. */
const validateParentManagers = (entityTypes: readonly EntityType[], policies: PolicyMatrix, { hierarchy }: ResolvedHierarchy) => {
  for (const entityType of entityTypes) {
    if (!hierarchy.isChannel(entityType)) continue;
    const index = buildPolicyIndex(policies, entityType);
    for (const channelType of hierarchy.getOrderedAncestors(entityType)) {
      for (const role of hierarchy.getRoles(channelType)) {
        if (hierarchy.elevatedRoles.has(`${channelType}:${role}`)) continue;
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
  /** Access scopes for API keys and access tokens, derived from the matrix. */
  accessScopes: AccessScopes;
}

/**
 * Builds the permissions config from the app's callback, which runs once per channel type, product type and `user`.
 * @param hierarchy - The app's when left out; a test passes a fixture's.
 * @throws Error for a channel role set twice on one type, or a `user` cell other than `read: 1`.
 * @throws Error for a row of `participant`, whose one cell, `read` on the organization, the template sets.
 * @throws Error for a row condition on `create`.
 * @throws Error for a visitor view on a channel type or `user`, and when the callback throws for `user`.
 * @throws Error for `visitorView()` called twice on one type.
 * @throws Error for a role rank the cells contradict, or an elevated role declared after one that is not.
 * @throws Error for an `update` or `delete` cell a role that is not elevated holds on a channel below its own.
 */
export const configurePermissions = (
  entityTypes: readonly EntityType[],
  callback: PolicyCallback,
  hierarchy?: EntityHierarchy,
): PermissionsConfigResult => {
  const policies: PolicyMatrix = {};
  const visitorViews: VisitorViews = {};

  const resolved = resolveHierarchy(hierarchy);
  const { channelEntityTypes, getRoles } = resolved;
  const organizationRoles: readonly string[] = getRoles('organization');
  // The hierarchy's load rule puts `participant` last wherever the organization declares it.
  const participant = organizationRoles.includes(participantRole) ? resolved.hierarchy.getLeastPrivilegedRole('organization') : null;

  for (const entityType of entityTypes) {
    const entries: PolicyEntry[] = [];
    const builders = recordFromKeys(channelEntityTypes, (channelType) =>
      createChannelPolicyBuilder(entityType, channelType, resolved.hierarchy.getInviteRoles(channelType), entries),
    );
    if (participant) builders.organization[participant] = refuseParticipantRow(entityType);
    // Cast: `recordFromKeys` cannot pair each channel with the roles the hierarchy declares for it.
    const channels = builders as ChannelPolicyBuilder;

    const config: PolicyConfiguration = {
      entityType,
      channels,
      visitorView: () => {
        if (entityType === 'user' || channelEntityTypes.some((type) => type === entityType)) {
          throw new Error(`[Permission] visitorView() on "${entityType}": a share opens one product row, never a channel or a person.`);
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

    if (participant && entityType === 'organization') {
      const permissions = recordFromKeys(appConfig.entityActions, (action) => (action === 'read' ? 1 : 0));
      entries.push({ channelType: 'organization', role: participant, permissions });
    }

    if (entries.length > 0) policies[entityType] = entries;
  }
  validateRoleRank(entityTypes, policies, resolved);
  validateParentManagers(entityTypes, policies, resolved);

  return { policyMatrix: policies, visitorViews, accessScopes: deriveAccessScopes(policies) };
};
