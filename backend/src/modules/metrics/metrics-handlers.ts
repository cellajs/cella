// review status:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { appCountsLogger } from 'shared/telemetry/otel';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { metricRoutes } from '#/modules/metrics/metrics-routes';
import { requireNoRecentCount, sendAppCounts } from '#/modules/metrics/operations/app-counts-record';
import { getPublicCountsOp } from '#/modules/metrics/operations/get-public-counts';
import { log } from '#/utils/logger';

const app = new OpenAPIHono<Env>();

app.openapi(metricRoutes.getPublicCounts, async (ctx) => ctx.json(await getPublicCountsOp(ctx), 200));

app.openapi(metricRoutes.sendAppCounts, async (ctx) => {
  const logger = appCountsLogger();
  if (!logger) throw new AppError(409, 'telemetry_export_off', 'info');
  requireNoRecentCount();
  // Unawaited: the answer never waits on the count.
  sendAppCounts(logger).catch((error) => log.error('App counts: the count was not sent', { error }));
  return ctx.body(null, 202);
});

export const metricHandlers = app;
