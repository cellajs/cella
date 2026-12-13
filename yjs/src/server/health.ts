// review:flipvanhaaren status:reviewed (2026-12-13, 148fd210)

import process from 'node:process';
import { Hono } from 'hono';
import { servicePaths } from 'shared';
import { getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import { createHealthApp } from 'shared/service/health-app';
import { gradeEventLoop, worstStatus } from '#/lib/health-grades';
import { logListenerStatus } from '../data/listener';
import { env } from '../env';

const version = env.RELEASE_SHA;

/** Returns health of relay. */
const healthRoutes = createHealthApp({
  version,
  full: () => {
    const listener = logListenerStatus();
    // A listener that is down leaves outside writes to the live stamp, up to a minute late: degraded, not down.
    const listenerGrade = listener === 'connecting' ? 'degraded' : 'healthy';
    const status = worstStatus(gradeEventLoop(getEventLoopDelayMs()), listenerGrade);
    return {
      httpStatus: 200,
      body: { status, version, uptime: Math.floor(process.uptime()), listener },
    };
  },
});

/** The relay's health endpoint, on the bare path and under `/yjs`. */
export const healthApp = new Hono().route('/', healthRoutes).route(servicePaths.yjs, healthRoutes);
