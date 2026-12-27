// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { countLtiConnections } from '#/modules/connections/connections-queries';
import type { TenantModel } from '#/modules/tenants/tenants-db';

/**
 * Rejects a new LTI connection in a tenant at its quota; a check before an insert runs under `lockTenantQuota`.
 * @throws AppError 403 `lti_connection_limit_reached` with the cap in `meta.quota`.
 */
export async function requireLtiConnectionQuota(ctx: DbContext, tenant: Pick<TenantModel, 'id' | 'restrictions'>): Promise<void> {
  const quota = tenant.restrictions.quotas.ltiConnection;
  if (quota === 'unlimited' || (await countLtiConnections(ctx, { organizationId: tenant.id })) < quota) return;
  throw new AppError(403, 'lti_connection_limit_reached', 'info', { meta: { quota } });
}
