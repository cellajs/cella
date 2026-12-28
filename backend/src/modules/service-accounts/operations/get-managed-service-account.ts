// review:unreviewed

import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { mayManageServiceAccount, organizationRole } from '#/modules/service-accounts/helpers/organization-role';
import { findServiceAccountInTenant } from '#/modules/service-accounts/service-accounts-queries';
import { accessFrom } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';

/**
 * The service account a management route identifies and its organization, checked for update before the account is read.
 * A key, a roll or a re-enable never hands out more than the caller holds.
 * @throws AppError 404 `not_found` (`meta.resource: 'serviceAccount'`) for an account of another organization or none.
 * @throws AppError 403 `forbidden` (`meta.reason: 'role_exceeds_actor'`) when the account's role outranks the caller's.
 */
export async function getManagedServiceAccount(ctx: UserContext & OrgContext, serviceAccountId: string) {
  const { entity: organization } = await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  const account = await findServiceAccountInTenant(ctx, { id: serviceAccountId, organizationId: ctx.var.organizationId });
  if (!account) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'serviceAccount' } });
  const role = organizationRole(account);
  if (!mayManageServiceAccount(accessFrom(ctx), organization, role))
    throw new AppError(403, 'forbidden', 'warn', { entityType: 'organization', meta: { reason: 'role_exceeds_actor', role } });
  return { account, organization };
}
