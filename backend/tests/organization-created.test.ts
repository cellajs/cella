// review status:unreviewed

import { eq } from 'drizzle-orm';
import { createDemo, type Tenant } from 'sdk';
import { appConfig } from 'shared';
import { afterAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { onMutation } from '#/lib/mutation-bus';
import { organizationsTable } from '#/modules/organization/organization-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { defaultHeaders, overrideConfig } from './fixtures';
import { clearSecurityTestData } from './security/helpers';
import { createAppClient } from './test-client';

overrideConfig(appConfig.has, { demos: true });

/** An app fills each new demo from an `organization.created` handler. */
describe('organization.created', async () => {
  const call = await createAppClient();
  const handled: { kind: string; organizationId: string; actorId: string; createdIds: string[] }[] = [];
  let failing = false;

  onMutation('organization.created', async (ctx, { after = [] }) => {
    const { tenant, organization, actor } = ctx.var;
    handled.push({ kind: tenant.kind, organizationId: organization.id, actorId: actor.id, createdIds: after.map(({ id }) => id) });
    if (failing) throw new Error('A failing demo fill');
  });

  afterAll(clearSecurityTestData);

  const takeDemo = (address: string) => call(createDemo, { headers: { ...defaultHeaders, 'x-forwarded-for': address } });

  it('runs in the demo build as the demo account inside its organization, and a throw rolls the demo back', async () => {
    const built = await takeDemo('10.0.240.1');
    expect(built.response.status).toBe(201);
    const { id: tenantId, organization } = built.data as Tenant & { organization: { id: string } };
    const [{ createdBy }] = await db.select({ createdBy: tenantsTable.createdBy }).from(tenantsTable).where(eq(tenantsTable.id, tenantId));
    expect(handled).toEqual([{ kind: 'demo', organizationId: organization.id, actorId: createdBy, createdIds: [organization.id] }]);

    failing = true;
    expect((await takeDemo('10.0.240.2')).response.status).toBe(500);
    const rolledBack = handled[1].organizationId;
    expect(await db.select({ id: organizationsTable.id }).from(organizationsTable).where(eq(organizationsTable.id, rolledBack))).toEqual([]);
  });
});
