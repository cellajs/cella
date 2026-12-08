import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { updateStamps } from '#/db/utils/stamps';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { requireStepUp } from '#/modules/auth/core';
import { organizationRole } from '#/modules/service-accounts/helpers/organization-role';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { updateServiceAccount } from '#/modules/service-accounts/service-accounts-queries';
import type { UpdateServiceAccountInput } from '#/modules/service-accounts/service-accounts-schema';
import { log } from '#/utils/logger';

/**
 * Updates name and status; re-enabling asks the same step-up as a new key because it restores the keys' access.
 * @throws AppError 409 `service_account_pending` for a status change of a pending installation.
 */
export async function updateServiceAccountOp(ctx: UserContext, serviceAccountId: string, input: UpdateServiceAccountInput) {
  const { account } = await getManagedServiceAccount(ctx, serviceAccountId);
  if (input.status && account.status === 'pending') throw new AppError(409, 'service_account_pending', 'warn', { meta: { serviceAccountId } });
  if (input.status === 'active' && account.status !== 'active') await requireStepUp(ctx, 'factor');
  const updated = await updateServiceAccount(ctx, {
    id: serviceAccountId,
    tenantId: ctx.var.tenantId,
    values: { ...input, ...updateStamps(ctx.var.actor.id) },
  });
  if (!updated) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'serviceAccount' } });
  invalidateCache.serviceAccount(updated);
  log.info('Service account updated', { serviceAccountId, status: updated.status });
  return { ...(await withActorRef(ctx, updated)), role: organizationRole(updated), lastSeenAt: account.lastSeenAt };
}
