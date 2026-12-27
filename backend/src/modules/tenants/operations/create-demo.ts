// review:unreviewed

import { eq } from 'drizzle-orm';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { withActorRef } from '#/modules/actors/actor-refs';
import { findSession, insertAnonymousUser, startAnonymousSession } from '#/modules/auth/core';
import { createTenant } from '#/modules/tenants/operations/create-tenant';
import { kindRestrictionsPatch } from '#/modules/tenants/tenant-restrictions';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { countTenantsCreatedSince, findDemoTenant, findTenant, lockDemoCreation } from '#/modules/tenants/tenants-queries';
import { isoDateAgo, isoDateIn } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';
import { defaultWelcomeText } from '#json/text-blocks.app.json';

const dbCtx = { var: { db: baseDb } };

/**
 * Signs the browser into its active demo or creates a new one with an anonymous session that expires with the tenant.
 * @throws AppError 409 `demo_signed_in` if a non-demo account is signed in; 503 `demo_unavailable` at the daily cap.
 */
export async function createDemoOp(ctx: RequestContext) {
  const presented = await findSession(ctx);
  if (presented) {
    if (presented.session.authMethod !== 'anonymous') throw new AppError(409, 'demo_signed_in', 'info');
    const own = await findDemoTenant(dbCtx, { userId: presented.user.id });
    if (own) return { tenant: await withActorRef(dbCtx, own), created: false };
    // The demo this session held is over: a new one replaces it, session and all
  }

  const handle = nanoid(10);
  const expiresAt = isoDateIn(new TimeSpan(appConfig.retention.demoTenantDays, 'd'));
  const { user, tenant } = await createTenant({
    tenant: { kind: 'demo', expiresAt, restrictions: kindRestrictionsPatch('demo') },
    organization: { name: `${appConfig.name} demo`, shortName: 'Demo', slug: `demo-${handle}`, welcomeText: defaultWelcomeText },
    resolveCreator: async (txCtx) => {
      await lockDemoCreation(txCtx);
      const takenToday = await countTenantsCreatedSince(txCtx, { kind: 'demo', since: isoDateAgo(new TimeSpan(1, 'd')) });
      if (takenToday >= appConfig.demo.perDay) throw new AppError(503, 'demo_unavailable', 'warn', { meta: { reason: 'daily_cap' } });
      return insertAnonymousUser(txCtx, { id: generateId(), name: 'Guest', slug: `demo-${handle}` });
    },
  });
  await startAnonymousSession(ctx, user, { expiresAt });
  log.info('Demo created', { organizationId: tenant.id });

  const created = await findTenant(dbCtx, { where: eq(tenantsTable.id, tenant.id) });
  if (!created) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'created_tenant_not_found', organizationId: tenant.id } });
  return { tenant: await withActorRef(dbCtx, created), created: true };
}
