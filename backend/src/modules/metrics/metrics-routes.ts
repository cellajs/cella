// review:unreviewed

import { createXRoutes, errors, json, xRoute } from '#/core/x-routes';
import { publicGuard } from '#/middlewares/guard';
import { appCountsAskLimiter } from '#/middlewares/rate-limiter/limiters';
import { requireNoBot } from '#/middlewares/require-no-bot';
import { mockPublicCountsResponse } from '#/modules/metrics/metrics-mocks';
import { publicCountsSchema } from '#/modules/metrics/metrics-schema';

export const metricRoutes = createXRoutes(['metrics', 'cella'], {
  getPublicCounts: xRoute({
    method: 'get',
    path: '/',
    xGuard: [publicGuard],
    xEnabledBy: { feature: 'publicCounts' },
    middleware: requireNoBot,
    summary: 'Get public counts',
    description: 'Returns public counts of users and each channel entity type (such as organizations). Cached in memory for 1 minute.',
    responses: { 200: json('Public counts', publicCountsSchema, mockPublicCountsResponse()) },
  }),
  sendAppCounts: xRoute({
    method: 'post',
    path: '/~send-counts',
    xGuard: [publicGuard],
    xRateLimiter: [appCountsAskLimiter],
    summary: 'Send app counts',
    description:
      'Triggers an asynchronous app count and responds immediately with 202. Emits a single `app.counts` log record via OpenTelemetry export; rate-limited to once every 10 minutes per process (returns 429 within that window) and returns 409 `telemetry_export_off` if telemetry export is disabled.',
    responses: { 202: { description: 'Count started' }, ...errors(409) },
  }),
});
