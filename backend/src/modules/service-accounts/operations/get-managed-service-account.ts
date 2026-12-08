import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { mayManageServiceAccount, organizationRole } from '#/modules/service-accounts/helpers/organization-role';
import { findServiceAccountInTenant } from '#/modules/service-accounts/service-accounts-queries';
import { accessFrom, withoutSystemAdmin } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';

/**
 * The service account a management route names and its organization, checked for update before the account is read.
 * A key, a roll or a re-enable never hands out more than the caller holds.
 * @throws AppError 404 `not_found` (`meta.resource: 'serviceAccount'`) for an account of another tenant or none.
 * @throws AppError 403 `forbidden` (`meta.reason: 'role_exceeds_actor'`) when the account's role outranks the caller's.
 */
export async function getManagedServiceAccount(ctx: UserContext, serviceAccountId: string) {
  const { entity: organization } = await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  const account = await findServiceAccountInTenant(ctx, { id: serviceAccountId, tenantId: ctx.var.tenantId });
  if (!account) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'serviceAccount' } });
  const role = organizationRole(account);
  if (!mayManageServiceAccount(accessFrom(ctx), organization, role))
    throw new AppError(403, 'forbidden', 'warn', { entityType: 'organization', meta: { reason: 'role_exceeds_actor', role } });
  return { account, organization };
}

/**
 * Refuses a caller who may manage an account at `role` only as a system admin: the key would never authenticate.
 * @throws AppError 403 `forbidden` (`meta.reason: 'issuer_not_a_member'`)
 */
export function requireKeyIssuer(ctx: UserContext, organization: Parameters<typeof mayManageServiceAccount>[1], role: string): void {
  if (mayManageServiceAccount(withoutSystemAdmin(accessFrom(ctx)), organization, role)) return;
  throw new AppError(403, 'forbidden', 'warn', { entityType: 'organization', meta: { reason: 'issuer_not_a_member', role } });
}
