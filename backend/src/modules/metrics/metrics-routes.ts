// review status:unreviewed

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
    description:
      'Returns the number of users and of each channel entity type, such as organizations. This endpoint is public and uses a 1 minute in memory cache for performance.',
    responses: { 200: json('Public counts', publicCountsSchema, mockPublicCountsResponse()) },
  }),
  sendAppCounts: xRoute({
    method: 'post',
    path: '/~send-counts',
    xGuard: [publicGuard],
    xRateLimiter: [appCountsAskLimiter],
    summary: 'Send app counts',
    description:
      'Starts a count of the app and answers before it runs. The count leaves as one log record of the event `app.counts` over the app’s OpenTelemetry export, to the monitor that receives its telemetry. A process counts at most once in 10 minutes: an ask within them answers 429. Without a telemetry export it answers 409 `telemetry_export_off`.',
    responses: { 202: { description: 'Count started' }, ...errors(409) },
  }),
});
