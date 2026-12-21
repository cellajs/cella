// review:unreviewed

import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { sendSecurityInboxEmail } from '#/modules/auth/core';
import { kindRestrictionsPatch } from '#/modules/tenants/tenant-restrictions';
import type { TenantModel } from '#/modules/tenants/tenants-db';
import { insertTenant } from '#/modules/tenants/tenants-queries';
import { log } from '#/utils/logger';

/** Creates a self-serve `live` tenant. */
export async function createTenant(ctx: DbContext, { createdBy, userEmail }: { createdBy: string; userEmail: string }): Promise<TenantModel> {
  const tenant = await insertTenant(ctx, { values: { createdBy, kind: 'live', restrictions: kindRestrictionsPatch('live') } });

  log.info('Tenant created', { tenantId: tenant.id, createdBy });

  // Throttle operator emails per creator because any signed-in user can create tenants.
  if (appConfig.tenantKinds[tenant.kind].operatorEmails)
    await sendSecurityInboxEmail('tenant-created', { tenantId: tenant.id, userEmail }, createdBy);

  return tenant;
}
