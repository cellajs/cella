// review:reviewed by:flipvanhaaren (2026-12-13, 148fd210)

import { Hono } from 'hono';
import { servicePaths } from 'shared';
import { getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import { createHealthApp } from 'shared/service/health-app';
import { gradeEventLoop } from '#/lib/health-grades';
import { logListenerStatus } from '../data/listener';
import { env } from '../env';

/** The relay's process and its log listener. */
const healthRoutes = createHealthApp({
  version: env.RELEASE_SHA,
  components: () => ({
    yjs: { status: gradeEventLoop(getEventLoopDelayMs()) },
    // A listener that is down leaves outside writes to the active stamp, up to a minute late: degraded, not down.
    listener: logListenerStatus() === 'connecting' ? { status: 'degraded', reason: 'listener_connecting' } : { status: 'healthy' },
  }),
});

/** The relay's health endpoint, on the bare path and under `/yjs`. */
export const healthApp = new Hono().route('/', healthRoutes).route(servicePaths.yjs, healthRoutes);
