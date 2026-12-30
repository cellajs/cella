// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { requireStepUp } from '#/modules/auth/core';
import { organizationRole } from '#/modules/service-accounts/helpers/organization-role';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { servedServiceAccount } from '#/modules/service-accounts/service-accounts-db';
import { updateServiceAccount } from '#/modules/service-accounts/service-accounts-queries';
import type { updateServiceAccountBodySchema } from '#/modules/service-accounts/service-accounts-schema';
import { log } from '#/utils/logger';

/**
 * Updates name and status; re-enabling asks the same step-up as a new API key because it restores the API keys' access.
 * @throws AppError 409 `service_account_pending` for a status change of a pending installation.
 */
export async function updateServiceAccountOp(
  ctx: UserContext & OrgContext,
  serviceAccountId: string,
  input: z.infer<typeof updateServiceAccountBodySchema>,
) {
  const { account } = await getManagedServiceAccount(ctx, serviceAccountId);
  if (input.status && account.status === 'pending') throw new AppError(409, 'service_account_pending', 'warn', { meta: { serviceAccountId } });
  if (input.status === 'active' && account.status !== 'active') await requireStepUp(ctx, 'factor');
  const updated = await updateServiceAccount(ctx, {
    id: serviceAccountId,
    organizationId: ctx.var.organizationId,
    values: input,
    by: ctx.var.actor.id,
  });
  if (!updated) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'serviceAccount' } });
  invalidateCache.serviceAccount(updated);
  log.info('Service account updated', { serviceAccountId, status: updated.status });
  return { ...(await withActorRef(ctx, servedServiceAccount(updated))), role: organizationRole(updated), lastSeenAt: account.lastSeenAt };
}
