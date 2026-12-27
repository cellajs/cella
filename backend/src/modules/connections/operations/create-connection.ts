// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { withActorRef } from '#/modules/actors/actor-refs';
import { isFederationConfigured } from '#/modules/auth/core';
import { insertConnection } from '#/modules/connections/connections-queries';
import type { createConnectionBodySchema } from '#/modules/connections/connections-schema';
import { requireClaimValuesFree } from '#/modules/connections/operations/require-claim-values-free';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { log } from '#/utils/logger';

/**
 * Connects an institution to the tenant's organization.
 * @throws AppError 404 `not_found` for a tenant that does not exist.
 * @throws AppError 400 `sso_not_configured` without the federation's client secret, 409 `resource_already_exists`
 *   when a domain is taken or the tenant already has an SSO connection.
 */
export async function createConnectionOp(
  ctx: { var: Pick<UserContext['var'], 'db' | 'user'> },
  organizationId: string,
  input: z.infer<typeof createConnectionBodySchema>,
) {
  const { federation, name, claimValues, idpEntityIds, status, jitProvisioning } = input;

  if (!(await loadTenant(organizationId))) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'tenant' } });
  if (!isFederationConfigured(federation)) throw new AppError(400, 'sso_not_configured', 'error', { meta: { authMethod: federation } });
  await requireClaimValuesFree(ctx, { federation, claimValues });

  const connection = await insertConnection(ctx, {
    values: {
      organizationId,
      kind: 'sso',
      federation,
      name,
      claimValues,
      status,
      jitProvisioning,
      config: { idpEntityIds },
      createdBy: ctx.var.user.id,
    },
  });

  log.info('Connection created', { connectionId: connection.id, organizationId: connection.organizationId, federation });

  return withActorRef(ctx, connection);
}
