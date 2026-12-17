// review:unreviewed

import { Hono } from 'hono';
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

// A monitor that counts named log records leaves demo and test tenants out by the kind a record names.
describe('log', () => {
  it("names the request tenant's kind beside its id alone", async () => {
    const [{ id }] = await maintenanceDb.insert(tenantsTable).values({ kind: 'test' }).returning({ id: tenantsTable.id });
    const tenant = await loadTenant(id);
    if (!tenant) throw new Error('The tenant row did not load');
    const lines: Record<string, unknown>[] = [];
    vi.spyOn(baseLog, 'info').mockImplementation((_msg, meta) => {
      lines.push({ tenantId: meta?.['tenant.id'] ?? meta?.tenantId, kind: meta?.tenantKind });
    });

    const app = new Hono<Env>();
    app.use((ctx, next) => runWithLogContext(ctx, next));
    app.get('/', (ctx) => {
      ctx.set('tenantId', tenant.id);
      ctx.set('tenant', tenant);
      log.info('In the tenant');
      log.info('Of another tenant', { tenantId: 'other1' });
      log.info('Of another tenant, named as the export names it', { 'tenant.id': 'other2' });
      return ctx.body(null, 204);
    });
    expect((await app.request('/')).status).toBe(204);
    log.info('Outside a request');

    expect(lines).toEqual([
      { tenantId: id, kind: 'test' },
      { tenantId: 'other1', kind: undefined },
      { tenantId: 'other2', kind: undefined },
      { tenantId: undefined, kind: undefined },
    ]);
  });
});
