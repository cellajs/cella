import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { appConfig, hierarchy } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid, nanoidTenant } from 'shared/utils/nanoid';
import type { DbContext, Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { tenantWriteById } from '#/db/tenant-transaction';
import { withActorRef } from '#/modules/actors/actor-refs';
import { findSession, insertAnonymousUser, startAnonymousSession } from '#/modules/auth/core';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { insertOrganizations } from '#/modules/organization/organization-queries';
import { kindRestrictionsPatch } from '#/modules/tenants/tenant-restrictions';
import { type TenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import { countTenantsCreatedSince, findDemoTenant, findTenant, insertTenant, lockDemoCreation } from '#/modules/tenants/tenants-queries';
import type { UserModel } from '#/modules/user/user-db';
import { isoDateAgo, isoDateIn } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';
import { defaultWelcomeText } from '#json/text-blocks.app.json';

const dbCtx = { var: { db: baseDb } };

/** Rows `createDemo` wrote before the fillers run; the demo account administers `organization`. */
export interface DemoCreated {
  user: UserModel;
  tenant: TenantModel;
  organization: OrganizationModel;
}

/**
 * Fills a demo with content inside the create's tenant transaction: a throw rolls the whole demo back.
 * Product rows go through `ctx.var.db`, which runs as the demo's tenant.
 */
export type DemoFiller = (ctx: DbContext, demo: DemoCreated) => Promise<void>;

const demoFillers: DemoFiller[] = [];

/**
 * Adds a filler every new demo runs, after the fillers registered before it.
 * @public
 */
export function registerDemoFiller(fill: DemoFiller): void {
  demoFillers.push(fill);
}

/**
 * Builds a demo in one tenant transaction: a throw anywhere, the demo fillers included, rolls the demo back.
 * Builds wait for each other: a burst at the day's cap counts one demo at a time.
 * @throws AppError 503 `demo_unavailable` once the day's demos are taken.
 */
async function buildDemo() {
  const tenantId = nanoidTenant();
  const userId = generateId();
  const handle = nanoid(10);
  const name = `${appConfig.name} demo`;
  const expiresAt = isoDateIn(new TimeSpan(appConfig.retention.demoTenantDays, 'd'));

  return tenantWriteById(tenantId, async (tx) => {
    const txCtx = { var: { db: tx } };
    await lockDemoCreation(txCtx);
    const takenToday = await countTenantsCreatedSince(txCtx, { kind: 'demo', since: isoDateAgo(new TimeSpan(1, 'd')) });
    if (takenToday >= appConfig.demo.perDay) throw new AppError(503, 'demo_unavailable', 'warn', { meta: { reason: 'daily_cap' } });

    const user = await insertAnonymousUser(txCtx, { id: userId, name: 'Guest', slug: `demo-${handle}` });
    const tenant = await insertTenant(txCtx, {
      values: { id: tenantId, name, kind: 'demo', createdBy: userId, expiresAt, restrictions: kindRestrictionsPatch('demo') },
    });
    const [organization] = await insertOrganizations(txCtx, {
      orgs: [{ name, shortName: 'Demo', slug: `demo-${handle}`, tenantId, welcomeText: defaultWelcomeText, createdBy: userId }],
    });
    const role = hierarchy.getMostPrivilegedRole('organization');
    await insertMemberships(txCtx, { items: [{ userId, createdBy: userId, role, entity: organization }] });

    for (const fill of demoFillers) await fill(txCtx, { user, tenant, organization });
    return { user, tenant, organization, expiresAt };
  });
}

/**
 * Signs this browser in to a demo: the live demo its session holds, else a newly built demo.
 * Its anonymous session signs in nothing else, never counts as stepped up and ends with the tenant.
 * @returns The demo's tenant, with its organization, and whether this request built it.
 * @throws AppError 409 `demo_signed_in` while an account that is no demo is signed in here; 503 `demo_unavailable` once
 * the day's demos are taken.
 */
export async function createDemoOp(ctx: Context<Env>) {
  const presented = await findSession(ctx);
  if (presented) {
    if (presented.session.authMethod !== 'anonymous') throw new AppError(409, 'demo_signed_in', 'info');
    const own = await findDemoTenant(dbCtx, { userId: presented.user.id });
    if (own) return { tenant: await withActorRef(dbCtx, own), created: false };
    // The demo this session held is over: a new one replaces it, session and all
  }

  const { user, tenant, expiresAt } = await buildDemo();
  await startAnonymousSession(ctx, user, { expiresAt });
  log.info('Demo created', { tenantId: tenant.id });

  const created = await findTenant(dbCtx, { where: eq(tenantsTable.id, tenant.id) });
  if (!created) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'created_tenant_not_found', tenantId: tenant.id } });
  return { tenant: await withActorRef(dbCtx, created), created: true };
}
