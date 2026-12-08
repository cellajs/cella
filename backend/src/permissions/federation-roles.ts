import { buildPolicyIndex, type EntityHierarchy, hierarchy, type PolicyMatrix, policyMatrix, resolveHierarchy } from 'shared';

/** What a membership at `role` in a channel of `channelType` administers: `elevated`, and each non-zero `update` or `delete` cell it holds on a channel type. */
const administeredBy = (channelType: string, role: string, entityHierarchy: EntityHierarchy, policies: PolicyMatrix) => {
  const { hierarchy: resolved, channelEntityTypes } = resolveHierarchy({ hierarchy: entityHierarchy });
  const cells = channelEntityTypes.flatMap((type) => {
    const permissions = buildPolicyIndex(policies, type).get(`${channelType}:${role}`);
    if (!permissions) return [];
    return (['update', 'delete'] as const)
      .filter((action) => permissions[action] !== 0)
      .map((action) => `${type}.${action} = ${permissions[action]}`);
  });
  return resolved.elevatedGrants.has(`${channelType}:${role}`) ? ['elevated', ...cells] : cells;
};

/**
 * Whether a membership at `role` in a channel of `channelType` administers nothing: the role is not elevated there and
 * holds no `update` or `delete` cell on that channel type or one below it. Such a role manages no members either: a
 * membership write needs `update` on its channel.
 */
export const administersNothing = (
  channelType: string,
  role: string,
  entityHierarchy: EntityHierarchy = hierarchy,
  policies: PolicyMatrix = policyMatrix,
) => administeredBy(channelType, role, entityHierarchy, policies).length === 0;

/**
 * The role a federation (an LTI admission or an institution sign-in) gives for `role` in a channel of `channelType`: the
 * highest at or below it that administers nothing. The federation names no inviter whose rank could allow more.
 * @throws Error when no role at or below `role` administers nothing, which the boot check rules out for the organization.
 */
export const capFederationRole = <T extends string>(channelType: T, role: string) => {
  const capped = hierarchy
    .getRoles(channelType)
    .find((candidate) => !hierarchy.outranks(channelType, candidate, role) && administersNothing(channelType, candidate));
  if (capped === undefined) throw new Error(`capFederationRole: no ${channelType} role at or below "${role}" administers nothing`);
  return capped;
};

/**
 * Refuses a config whose least privileged organization role administers anything: a federation could then give no role
 * at all. The API runs it at boot with `lti` or `sso` on, and a template test runs it when a mode of the app turns
 * either on.
 * @throws Error naming the role and what it administers.
 */
export const assertLeastRoleAdministersNothing = (entityHierarchy: EntityHierarchy = hierarchy, policies: PolicyMatrix = policyMatrix) => {
  const least = resolveHierarchy({ hierarchy: entityHierarchy }).hierarchy.getLeastPrivilegedRole('organization');
  const administered = administeredBy('organization', least, entityHierarchy, policies);
  if (!administered.length) return;
  throw new Error(
    `Federation roles: the least privileged organization role "${least}" administers (${administered.join(', ')}). ` +
      'Make it neither elevated nor holding update or delete on the organization or a channel below it.',
  );
};
