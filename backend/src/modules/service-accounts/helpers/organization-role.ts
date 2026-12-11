// review status:unreviewed

import { type Access, checkAccess, checkRoleAssignment, hierarchy, rowToCheck } from 'shared';
import type { ActorBinding } from '#/core/context';
import { AppError } from '#/core/error';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';

/**
 * The account's organization role.
 * @throws AppError 500 for an account without an organization role, which only a direct database write makes.
 */
export function organizationRole({ bindings }: Pick<ServiceAccountModel, 'bindings'>) {
  const bound = bindings.find(({ channelType }) => channelType === 'organization')?.role;
  const role = hierarchy.getRoles('organization').find((declared) => declared === bound);
  if (!role) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'service_account_without_organization_role' } });
  return role;
}

/** Whether `access` may manage a service account bound at `role` in the organization, and so issue its keys. */
export const mayManageServiceAccount = (access: Access<ActorBinding>, organization: Parameters<typeof rowToCheck>[1], role: string): boolean => {
  const row = rowToCheck('organization', organization);
  return checkAccess(access, 'update', row).allowed && checkRoleAssignment(access, { channel: row, role, action: 'update' });
};
