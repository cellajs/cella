// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { bundleRoutes } from '#/modules/bundle/bundle-routes';
import { batchDeleteBundlesOp } from '#/modules/bundle/operations/batch-delete-bundles';
import { createBundleOp } from '#/modules/bundle/operations/create-bundle';
import { downloadBundleOp } from '#/modules/bundle/operations/download-bundle';
import { getBundleOp } from '#/modules/bundle/operations/get-bundle';
import { listBundlesOp } from '#/modules/bundle/operations/list-bundles';
import { notifyBundleOp } from '#/modules/bundle/operations/notify-bundle';
import { refreshBundleOp } from '#/modules/bundle/operations/refresh-bundle';
import { startBundleVolumeOp } from '#/modules/bundle/operations/start-bundle-volume';
import { readListPage } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

app.openapi(bundleRoutes.listBundles, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listBundlesOp(ctx, query, page)), 200);
});

app.openapi(bundleRoutes.createBundle, async (ctx) => {
  const { bundle, created } = await createBundleOp(ctx, ctx.req.valid('json'));
  return ctx.json(bundle, created ? 201 : 200);
});

app.openapi(bundleRoutes.getBundle, async (ctx) => ctx.json(await getBundleOp(ctx, ctx.req.valid('param').bundleId), 200));

app.openapi(bundleRoutes.startBundleVolume, async (ctx) => {
  return ctx.json(await startBundleVolumeOp(ctx, ctx.req.valid('param').bundleId, ctx.req.valid('json')), 200);
});

app.openapi(bundleRoutes.refreshBundle, async (ctx) => ctx.json(await refreshBundleOp(ctx, ctx.req.valid('param').bundleId), 200));

app.openapi(bundleRoutes.downloadBundle, async (ctx) => {
  return ctx.json(await downloadBundleOp(ctx, ctx.req.valid('param').bundleId, ctx.req.valid('json')), 200);
});

app.openapi(bundleRoutes.notifyBundle, async (ctx) => {
  await notifyBundleOp({ ...ctx.req.valid('param'), ...ctx.req.valid('query'), ...ctx.req.valid('form') });
  return ctx.body(null, 204);
});

app.openapi(bundleRoutes.batchDeleteBundles, async (ctx) => {
  const { ids, stx } = ctx.req.valid('json');
  return ctx.json(await batchDeleteBundlesOp(ctx, ids, stx), 200);
});

export const bundleHandlers = app;
