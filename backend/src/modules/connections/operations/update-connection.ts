// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { withActorRef } from '#/modules/actors/actor-refs';
import { findConnectionById, updateConnection } from '#/modules/connections/connections-queries';
import type { updateConnectionBodySchema } from '#/modules/connections/connections-schema';
import { requireClaimValuesFree } from '#/modules/connections/operations/require-claim-values-free';
import { log } from '#/utils/logger';

/**
 * Changes a tenant's SSO connection; its federation never changes.
 * @throws AppError 404 `not_found`, 409 `resource_already_exists` when a new domain is accepted by another connection.
 */
export async function updateConnectionOp(
  ctx: { var: Pick<UserContext['var'], 'db' | 'user'> },
  { id, organizationId }: { id: string; organizationId: string },
  input: z.infer<typeof updateConnectionBodySchema>,
) {
  const existing = await findConnectionById(ctx, { id, organizationId });
  // These routes manage SSO connections; an LTI connection is its organization admins' to manage.
  if (existing?.kind !== 'sso' || !existing.federation) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });

  const { name, claimValues, idpEntityIds, status, jitProvisioning } = input;

  if (claimValues) await requireClaimValuesFree(ctx, { federation: existing.federation, claimValues, excludeId: existing.id });

  const config = idpEntityIds ? { idpEntityIds } : undefined;

  const updated = await updateConnection(ctx, {
    id: existing.id,
    organizationId,
    values: { name, claimValues, status, jitProvisioning, config },
    by: ctx.var.user.id,
  });
  // The connection was deleted while this request ran.
  if (!updated) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });

  log.info('Connection updated', { connectionId: id, organizationId, status });

  return withActorRef(ctx, updated);
}
