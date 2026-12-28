// review:unreviewed

import { Hono } from 'hono';
import { hierarchy } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';

// The contract apps rely on: a list whose rows skip the readable-rows filter fails where routes are written and tested.
const [productType, otherProductType] = hierarchy.productTypes;

/** A list route that returns one row of `:type`, after reading `?filtered` through its readable-rows filter when given. */
const listApp = async () => {
  const { readListPage } = await import('#/utils/list-page');
  const { listedProductsWhere } = await import('#/permissions/readable-rows');
  const { runWithLogContext } = await import('#/utils/logger');
  const { getEntityTable } = await import('#/tables');
  const app = new Hono<Env>();
  app.use('*', (ctx, next) => runWithLogContext(ctx, () => next()));
  app.onError((error, ctx) => ctx.json({ message: error.message }, 500));
  app.get('/rows/:type', async (ctx) => {
    const { filtered, afterSeq, untilSeq } = ctx.req.query();
    const range = afterSeq && untilSeq ? { afterSeq: Number(afterSeq), untilSeq: Number(untilSeq) } : {};
    if (filtered && hierarchy.isProduct(filtered)) listedProductsWhere({ var: { organizationId: 'org-1' } }, getEntityTable(filtered));
    const read = async () => ({ items: [{ id: 'row-1', entityType: ctx.req.param('type'), seq: 5 }], total: 1 });
    return ctx.json(await readListPage(ctx, { maxPageSize: 10, skip: 0, ...range }, read));
  });
  return app;
};

afterEach(() => {
  vi.doUnmock('#/core/openapi-validation');
  vi.resetModules();
});

describe('a list page of entity rows', () => {
  it('returns a 500 that identifies the type when its request read the type through no readable-rows filter', async () => {
    const app = await listApp();
    const response = await app.request(`/rows/${productType}`);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ message: expect.stringContaining(`${productType} rows`) });
    if (otherProductType) expect((await app.request(`/rows/${productType}?filtered=${otherProductType}`)).status).toBe(500);
  });

  it('returns 200 once the request read the type through its readable-rows filter', async () => {
    const app = await listApp();
    expect((await app.request(`/rows/${productType}?filtered=${productType}`)).status).toBe(200);
  });

  it('returns a 500 for a range fetch whose operation ignored the range', async () => {
    const app = await listApp();
    const status = async (range: string) => (await app.request(`/rows/${productType}?filtered=${productType}&${range}`)).status;
    expect(await status('afterSeq=4&untilSeq=5')).toBe(200);
    expect(await status('afterSeq=5&untilSeq=7')).toBe(500);
    expect(await status('afterSeq=1&untilSeq=4')).toBe(500);
  });

  it('never checks in production', async () => {
    vi.resetModules();
    vi.doMock('#/core/openapi-validation', async (importOriginal) => ({ ...(await importOriginal<object>()), checksAuthoringRules: false }));
    const app = await listApp();
    expect((await app.request(`/rows/${productType}`)).status).toBe(200);
  });
});
