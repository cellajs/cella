// review:reviewed by:flipvanhaaren (2026-12-13, 8af43644)

import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { type ServerOptions, WebSocketServer } from 'ws';
import { yjsMaxUpdateBytes } from '#/modules/yjs/helpers/yjs-log';
import { resourceLimits } from '../constants';
import { closeDb } from '../data/db';
import { stopLogListener } from '../data/listener';
import { logNotifier } from '../data/log-notifier';
import { log } from '../lib/pino';
import { healthApp } from './health';
import { setupConnectionHandler, setupUpgradeHandler } from './upgrade';

let httpServer: ServerType | null = null;
let wss: WebSocketServer | null = null;

/** Starts the relay's WebSocket server to listen for incoming connections. */
export function startWsServer(): void {
  const { port } = appConfig.services.yjs;
  const server = serve({ fetch: healthApp.fetch, hostname: listenHost(), port }, () => {
    log.info('Yjs WebSocket server listening', { port });
  });
  httpServer = server;

  // @types/ws 8.18 lacks `closeTimeout`, which ws 8.23 reads.
  const options: ServerOptions & { closeTimeout: number } = {
    noServer: true,
    maxPayload: yjsMaxUpdateBytes,
    // The relay speaks no subprotocol: its handshake agrees to none a client offers (RFC 6455 §4.2.2).
    handleProtocols: () => false,
    closeTimeout: resourceLimits.socket.closeTimeoutMs,
  };
  const wsServer = new WebSocketServer(options);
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
