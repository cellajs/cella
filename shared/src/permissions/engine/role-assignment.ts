import { resolveHierarchy } from './resolve-hierarchy.ts';
import type { Binding, PermissionCheckOptions, RowToCheck } from './types.ts';

/** A role handed out on a channel: `update` gives it, `delete` removes a member who holds it. */
export interface RoleAssignment {
  channel: RowToCheck;
  role: string;
  action: 'update' | 'delete';
}

/**
 * A role the channel does not declare never passes; otherwise a system admin and the least-privileged role pass.
 * Another role may not outrank the actor's role on the channel unless an elevated role above it allows the action.
 * @param allows - The engine's decision: whether a subset of the actor's bindings allows the action on the channel.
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

  // Without the actor's bindings on the channel, only an elevated role above it can allow the action.
  const elevatedAbove = (binding: T) => !onChannel(binding) && hierarchy.elevatedGrants.has(`${binding.channelType}:${binding.role}`);
  return allows(bindings.filter(elevatedAbove));
};
