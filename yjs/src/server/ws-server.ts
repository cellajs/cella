// review:reviewed by:flipvanhaaren (2026-12-13, 8af43644)

import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { closeServer } from 'shared/service/service-lifecycle';
import { type ServerOptions, WebSocketServer } from 'ws';
import { yjsMaxUpdateBytes } from '#/modules/yjs/helpers/yjs-log';
import { resourceLimits } from '../constants';
import { closeDb } from '../data/db';
import { stopLogListener } from '../data/listener';
import { logNotifier } from '../data/log-notifier';
import { log } from '../lib/pino';
import { healthEndpoint } from './health';
import { setupConnectionHandler, setupUpgradeHandler } from './upgrade';

let httpServer: ServerType | null = null;
let wss: WebSocketServer | null = null;

/** Starts the relay's WebSocket server to listen for incoming connections. */
export function startWsServer(): void {
  const { port } = appConfig.services.yjs;
  const server = serve({ fetch: healthEndpoint.fetch, hostname: listenHost(), port }, () => {
    log.info('Yjs WebSocket server listening', { port });
  });
  httpServer = server;

  // @types/ws 8.18 lacks `closeTimeout`, which ws 8.23 reads.
  const options: ServerOptions & { closeTimeout: number } = {
    noServer: true,
    maxPayload: yjsMaxUpdateBytes,
    // Reject all WebSocket subprotocols (RFC 6455 §4.2.2).
    handleProtocols: () => false,
    closeTimeout: resourceLimits.socket.closeTimeoutMs,
  };
  const wsServer = new WebSocketServer(options);
  wss = wsServer;

  server.on('upgrade', setupUpgradeHandler(wsServer));
  setupConnectionHandler(wsServer);
}

/** Closes all sockets (1001), stops the log listener, flushes pending notices, and closes the DB pool. */
export async function closeWsServer(): Promise<void> {
  log.info('Yjs relay stopping...');

  if (wss) {
    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }
    wss.close();
    wss = null;
  }

  // Waits, bounded, for the open sockets to finish closing.
  await closeServer(httpServer ?? undefined);
  httpServer = null;

  await stopLogListener();
  // Flush notices for updates appended just before shutdown.
  await logNotifier.flush();
  await closeDb();

  log.info('Yjs relay stopped');
}

/** Returns the number of open WebSocket connections on this relay. */
export function getSocketCount(): number {
  return wss?.clients.size ?? 0;
}
