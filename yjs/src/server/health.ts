// review:reviewed by:flipvanhaaren (2026-12-13, 148fd210)

import { Hono } from 'hono';
import { servicePaths } from 'shared';
import { getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import { createHealthEndpoint } from 'shared/service/health-endpoint';
import { gradeEventLoop } from '#/lib/health-grades';
import { logListenerStatus } from '../data/listener';
import { env } from '../env';

const healthRoutes = createHealthEndpoint({
  version: env.RELEASE_SHA,
  components: () => ({
    yjs: { status: gradeEventLoop(getEventLoopDelayMs()) },
    // Report degraded while reconnecting; outside writes fall back to active-stamp polling (up to 1 min delay).
    listener: logListenerStatus() === 'connecting' ? { status: 'degraded', reason: 'listener_connecting' } : { status: 'healthy' },
  }),
});

/** The relay's health endpoint, on the bare path and under `/yjs`. */
export const healthEndpoint = new Hono().route('/', healthRoutes).route(servicePaths.yjs, healthRoutes);
