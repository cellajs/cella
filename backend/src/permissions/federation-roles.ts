// review:unreviewed

import { buildPolicyIndex, type EntityHierarchy, type EntityType, hierarchy, type PolicyMatrix, policyMatrix, resolveHierarchy } from 'shared';

/** The non-zero cells a `channelType:role` key holds on `types`, formatted `type.action = cell`. */
const roleCells = (policies: PolicyMatrix, roleKey: string, types: readonly EntityType[], actions?: readonly string[]) =>
  types.flatMap((type) =>
    Object.entries(buildPolicyIndex(policies, type).get(roleKey) ?? {})
      .filter(([action, cell]) => cell !== 0 && (!actions || actions.includes(action)))
      .map(([action, cell]) => `${type}.${action} = ${cell}`),
  );

/**
 * Whether `role` in a `channelType` channel is not elevated and holds no `update` or `delete` cell on a channel type.
 * Such a role manages no members either: a membership write needs `update` on its channel.
 */
export const administersNothing = (channelType: string, role: string) => administeredBy(channelType, role, hierarchy, policyMatrix).length === 0;

/** Each channel type with its roles that administer nothing (`administersNothing`). */
export const rolesAdministeringNothing = () =>
  hierarchy.channelTypes.map((channelType) => ({
    channelType,
    roles: hierarchy.getRoles(channelType).filter((role) => administersNothing(channelType, role)),
  }));

function administeredBy(channelType: string, role: string, entityHierarchy: EntityHierarchy, policies: PolicyMatrix) {
  const resolved = resolveHierarchy(entityHierarchy);
  const cells = roleCells(policies, `${channelType}:${role}`, resolved.channelTypes, ['update', 'delete']);
  return resolved.isElevated(channelType, role) ? ['elevated', ...cells] : cells;
}

/**
 * Rejects a config whose least privileged organization role administers anything: a federation gives that role.
 * @throws Error stating the role and what it administers.
 */
export function validateLeastRoleAdministersNothing(entityHierarchy: EntityHierarchy = hierarchy, policies: PolicyMatrix = policyMatrix) {
  const least = resolveHierarchy(entityHierarchy).getLeastPrivilegedRole('organization');
  const administered = administeredBy('organization', least, entityHierarchy, policies);
  if (!administered.length) return;
  throw new Error(
    `Federation roles: the least privileged organization role "${least}" administers (${administered.join(', ')}). ` +
      'Make it neither elevated nor holding update or delete on the organization or a channel below it.',
  );
}
