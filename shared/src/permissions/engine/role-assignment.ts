import { resolveHierarchy } from './resolve-hierarchy.ts';
import type { Binding, PermissionCheckOptions, RowToCheck } from './types.ts';

/** A role handed out on a channel: `update` gives it, `delete` removes a member who holds it. */
export interface RoleAssignment {
  channel: RowToCheck;
  role: string;
  action: 'update' | 'delete';
}

/**
 * Whether the actor may hand out a role on a channel. A role the channel does not declare never passes. A system admin
 * and the channel's least-privileged role always pass. Any other role may not outrank the actor's own role on the
 * channel (`outranks`), unless an elevated role above the channel allows the action, which hands out every role of it.
 * @param allows - Whether a set of the actor's bindings allows the assignment's action on its channel: the engine's
 * decision, which `checkRoleAssignment` computes.
 */
export const mayAssignRole = <T extends Binding>(
  bindings: T[],
  { channel: row, role }: RoleAssignment,
  allows: (bindings: T[]) => boolean,
  options: PermissionCheckOptions = {},
): boolean => {
  const { hierarchy } = resolveHierarchy(options);
  const channelType = row.entityType;
  const declared: readonly string[] = hierarchy.getRoles(channelType);
  if (!declared.includes(role)) return false;
  if (options.isSystemAdmin === true) return true;

  const onChannel = (binding: T) => binding.channelType === channelType && binding.channelId === row.id;
  const ownRole = bindings.find(onChannel)?.role ?? null;
  if (role === hierarchy.getLeastPrivilegedRole(channelType) || !hierarchy.outranks(channelType, role, ownRole)) return true;

  // Without the actor's rows on the channel, whatever still allows the action comes from an elevated role above it.
  const elevatedAbove = (binding: T) => !onChannel(binding) && hierarchy.elevatedGrants.has(`${binding.channelType}:${binding.role}`);
  return allows(bindings.filter(elevatedAbove));
};
