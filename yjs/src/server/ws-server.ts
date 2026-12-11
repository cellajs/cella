// review status:unreviewed

import process from 'node:process';
import { type ServerType, serve } from '@hono/node-server';
import { Hono } from 'hono';
import { appConfig, servicePaths } from 'shared';
import { getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import { createHealthApp } from 'shared/service/health-app';
import { listenHost } from 'shared/service/listen-host';
import { WebSocketServer } from 'ws';
import { gradeEventLoop } from '#/lib/health-grades';
import { yjsMaxUpdateBytes } from '#/modules/yjs/helpers/yjs-log';
import { closeDb } from '../data/db';
import { logListenerStatus, stopLogListener } from '../data/listener';
import { logNotifier } from '../data/log-notifier';
import { env } from '../env';
import { log } from '../lib/pino';
import { setupConnectionHandler, setupUpgradeHandler } from './upgrade';

let httpServer: ServerType | null = null;
let wss: WebSocketServer | null = null;

/** The shared health app, on the bare path and under `/yjs`; its public answer holds no socket or session counts. */
export function buildHttpApp(): Hono {
  const version = env.RELEASE_SHA;
  const healthApp = createHealthApp({
    version,
    full: () => {
      const eventLoopDelayMs = getEventLoopDelayMs();
      // A listener that is down leaves outside writes to the live stamp, up to a minute late: degraded, not down.
      const listener = logListenerStatus();
      const lagging = gradeEventLoop(eventLoopDelayMs);
      const status = lagging === 'healthy' && listener === 'connecting' ? 'degraded' : lagging;
      return {
        httpStatus: 200,
        body: { status, version, uptime: Math.floor(process.uptime()), listener },
      };
    },
  });

  const app = new Hono();
  app.route('/', healthApp);
  app.route(servicePaths.yjs, healthApp);
  return app;
}

/** Listens on the relay's port for the health app over HTTP and for editor sockets. */
export function startWsServer(): void {
  const { port } = appConfig.services.yjs;
  const server = serve({ fetch: buildHttpApp().fetch, hostname: listenHost(), port }, () => {
    log.info('Yjs WebSocket server listening', { port });
  });
  httpServer = server;

  // The relay speaks no subprotocol, so its handshake agrees to none a client offers (RFC 6455 §4.2.2).
  const wsServer = new WebSocketServer({ noServer: true, maxPayload: yjsMaxUpdateBytes, handleProtocols: () => false });
  wss = wsServer;

  server.on('upgrade', setupUpgradeHandler(wsServer));
  setupConnectionHandler(wsServer);
}

/** Closes every socket with 1001, then ends the log listener, flushes the notifier and ends the pool, in that order. */
export async function closeWsServer(): Promise<void> {
  log.info('Yjs relay stopping...');

  if (wss) {
    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }
    wss.close();
    wss = null;
  }

  if (httpServer) {
    httpServer.close();
    httpServer = null;
  }

  await stopLogListener();
  // Rows appended before the sockets closed still reach the other relays.
  await logNotifier.flush();
  await closeDb();

  log.info('Yjs relay stopped');
}

/** Open editor sockets on this relay. */
export function getSocketCount(): number {
  return wss?.clients.size ?? 0;
}
