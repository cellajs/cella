// review:unreviewed

import { getDecision } from './check.ts';
import { resolveHierarchy } from './resolve-hierarchy.ts';
import type { Access, Binding, PermissionRules, RowToCheck } from './types.ts';

/** A role handed out on a channel: `update` gives it, `delete` removes a member who holds it. */
export interface RoleAssignment {
  channel: RowToCheck;
  role: string;
  action: 'update' | 'delete';
}

/**
 * Whether the actor may hand out a role on a channel.
 * A role the channel does not declare never passes; otherwise the least-privileged role passes.
 * Another role may not outrank the actor's role on the channel unless an elevated role above it allows the action.
 */
export const mayAssignRole = (rules: PermissionRules, access: Access, { channel: row, role, action }: RoleAssignment): boolean => {
  const { hierarchy } = resolveHierarchy(rules.hierarchy);
  const channelType = row.entityType;
  const declared: readonly string[] = hierarchy.getRoles(channelType);
  if (!declared.includes(role)) return false;

  const bindings = 'visitor' in access ? [] : access.bindings;
  const onChannel = (binding: Binding) => binding.channelType === channelType && binding.channelId === row.id;
  const ownRole = bindings.find(onChannel)?.role ?? null;
  if (role === hierarchy.getLeastPrivilegedRole(channelType) || !hierarchy.outranks(channelType, role, ownRole)) return true;
  if ('visitor' in access) return false;

  // Without the actor's bindings on the channel, only an elevated role above it can allow the action.
  const elevatedAbove = (binding: Binding) => !onChannel(binding) && hierarchy.elevatedRoles.has(`${binding.channelType}:${binding.role}`);
  return getDecision(rules, { ...access, bindings: bindings.filter(elevatedAbove) }, row).can[action];
};
