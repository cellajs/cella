// review:unreviewed

import { buildPolicyIndex, type EntityHierarchy, type EntityType, hierarchy, type PolicyMatrix, policyMatrix, resolveHierarchy } from 'shared';

/** The non-zero cells a `channelType:role` key holds on `types`, formatted `type.action = cell`. */
export const roleCells = (policies: PolicyMatrix, roleKey: string, types: readonly EntityType[], actions?: readonly string[]) =>
  types.flatMap((type) =>
    Object.entries(buildPolicyIndex(policies, type).get(roleKey) ?? {})
      .filter(([action, cell]) => cell !== 0 && (!actions || actions.includes(action)))
      .map(([action, cell]) => `${type}.${action} = ${cell}`),
  );

const administeredBy = (channelType: string, role: string, entityHierarchy: EntityHierarchy, policies: PolicyMatrix) => {
  const { hierarchy: resolved, channelEntityTypes } = resolveHierarchy(entityHierarchy);
  const cells = roleCells(policies, `${channelType}:${role}`, channelEntityTypes, ['update', 'delete']);
  return resolved.elevatedRoles.has(`${channelType}:${role}`) ? ['elevated', ...cells] : cells;
};

/**
 * Whether `role` in a `channelType` channel is not elevated and holds no `update` or `delete` cell on a channel type.
 * Such a role manages no members either: a membership write needs `update` on its channel.
 */
export const administersNothing = (
  channelType: string,
  role: string,
  entityHierarchy: EntityHierarchy = hierarchy,
  policies: PolicyMatrix = policyMatrix,
) => administeredBy(channelType, role, entityHierarchy, policies).length === 0;

/**
 * Refuses a config whose least privileged organization role administers anything: a federation gives that role.
 * @throws Error naming the role and what it administers.
 */
export const validateLeastRoleAdministersNothing = (entityHierarchy: EntityHierarchy = hierarchy, policies: PolicyMatrix = policyMatrix) => {
  const least = resolveHierarchy(entityHierarchy).hierarchy.getLeastPrivilegedRole('organization');
  const administered = administeredBy('organization', least, entityHierarchy, policies);
  if (!administered.length) return;
  throw new Error(
    `Federation roles: the least privileged organization role "${least}" administers (${administered.join(', ')}). ` +
      'Make it neither elevated nor holding update or delete on the organization or a channel below it.',
  );
};
