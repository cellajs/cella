// review:unreviewed

import { Hono } from 'hono';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { baseLog } from '#/lib/pino';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { log, runWithLogContext } from '#/utils/logger';
import { maintenanceDb } from '../../tests/helpers';
import { clearDatabase } from '../../tests/test-utils';

afterEach(async () => {
  vi.restoreAllMocks();
  await clearDatabase();
});

// A monitor that counts named log records leaves demo and test tenants out by the kind a record holds.
describe('log', () => {
  it("states the request tenant's kind beside its organization's id alone", async () => {
    const id = generateId();
    await maintenanceDb.insert(tenantsTable).values({ id, kind: 'test' });
    const tenant = await loadTenant(id);
    if (!tenant) throw new Error('The tenant row did not load');
    const lines: Record<string, unknown>[] = [];
    vi.spyOn(baseLog, 'info').mockImplementation((_msg, meta) => {
      lines.push({ organizationId: meta?.['organization.id'] ?? meta?.organizationId, kind: meta?.tenantKind });
    });

    const app = new Hono<Env>();
    app.use((ctx, next) => runWithLogContext(ctx, next));
    app.get('/', (ctx) => {
      ctx.set('organizationId', id);
      ctx.set('tenant', tenant);
      log.info('In the organization');
      log.info('Of another organization', { organizationId: 'other1' });
      log.info('Of another organization, keyed as the export writes it', { 'organization.id': 'other2' });
      return ctx.body(null, 204);
    });
    expect((await app.request('/')).status).toBe(204);
    log.info('Outside a request');

    expect(lines).toEqual([
      { organizationId: id, kind: 'test' },
      { organizationId: 'other1', kind: undefined },
      { organizationId: 'other2', kind: undefined },
      { organizationId: undefined, kind: undefined },
    ]);
  });
});
