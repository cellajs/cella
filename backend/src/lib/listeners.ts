// review status:unreviewed

import { type IncomingMessage, STATUS_CODES } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { type ServerType, serve } from '@hono/node-server';
import { Hono } from 'hono';
import { listenHost } from 'shared/service/listen-host';
import type { Env } from '#/core/context';
import { cdcSecretRefusal, cdcSocket } from '#/lib/cdc-socket';
import { appErrorHandler } from '#/lib/error';
import { healthApp } from '#/lib/health';
import { instrumentRequest } from '#/middlewares/app';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { setRequestId } from '#/middlewares/request-id';
import { yjsInternalHandlers } from '#/modules/yjs/yjs-internal-handlers';
import { isPublicPeer } from '#/utils/ip-subnet';
import { log, runWithLogContext } from '#/utils/logger';

type FetchHandler = (request: Request) => Response | Promise<Response>;

interface ListenOptions {
  port: number;
  hostname?: string;
}

/** The public listener: it attaches no upgrade handler, and `/internal/*` answers 404 in any encoding. */
export function servePublic(
  { fetch, port, hostname = listenHost() }: ListenOptions & { fetch: FetchHandler },
  onListening?: (info: AddressInfo) => void,
): ServerType {
  return serve({ fetch, hostname, port, serverOptions: { keepAlive: true, keepAliveTimeout: 30_000, requestTimeout: 30_000 } }, onListening);
}

/**
 * Refuses a public peer before any route reads its secret: a port exposed by mistake still serves only private peers.
 * Forwarding headers are not read: behind the internal load balancer, its ACL decides who reaches the listener.
 */
function internalSourceRefusal(remoteAddress: string | undefined): string | undefined {
  if (!remoteAddress) return 'no peer address';
  return isPublicPeer(remoteAddress) ? 'public address' : undefined;
}

/** The internal listener's routes; `serveInternal` admits the CDC socket's upgrade under the same source policy. */
export const internalApp = new Hono<Env>();
// Mounted ahead of the refusal: a refused request gets its server span too.
internalApp.use('*', instrumentRequest);
internalApp.use('*', async (ctx, next) => {
  // A request that reaches the app without its node connection (`app.fetch` in-process) has no peer to admit.
  const peer = ctx.env?.incoming?.socket?.remoteAddress;
  const refusal = internalSourceRefusal(peer);
  if (!refusal) return next();
  log.warn('Internal listener refused a request', { ip: peer, reason: refusal });
  return ctx.body(null, 403);
});
internalApp.use('*', setRequestId);
// A relay route's write records this request as its source.
internalApp.use('*', (ctx, next) => runWithLogContext(ctx, () => next()));
internalApp.use('*', dynamicBodyLimit);
internalApp.route('/', healthApp);
internalApp.route('/internal/yjs', yjsInternalHandlers);
internalApp.onError(appErrorHandler);

const cdcPath = '/internal/cdc';

/** Compares the raw target: a normalized path would let a proxy alias `/api/%2e%2e/internal/cdc` to the socket. */
export function isCdcUpgradePath(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const queryStart = rawUrl.indexOf('?');
  return (queryStart === -1 ? rawUrl : rawUrl.slice(0, queryStart)) === cdcPath;
}

function refuseUpgrade(socket: Duplex, status: 401 | 403 | 404): void {
  socket.write(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n\r\n`);
  socket.destroy();
}

/** The internal listener admits private-network and loopback peers only, and each route still checks its own secret. */
export function serveInternal(
  { port, hostname = listenHost() }: ListenOptions,
  onListening?: (info: AddressInfo) => void,
): { server: ServerType; close: () => void } {
  const server = serve({ fetch: internalApp.fetch, hostname, port }, onListening);
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const peer = request.socket.remoteAddress;
    if (!isCdcUpgradePath(request.url)) return refuseUpgrade(socket, 404);
    const sourceRefusal = internalSourceRefusal(peer);
    if (sourceRefusal) {
      log.warn('Internal listener refused an upgrade', { ip: peer, reason: sourceRefusal });
      return refuseUpgrade(socket, 403);
    }
    const secretRefusal = cdcSecretRefusal(request.headers['x-cdc-secret']);
    if (secretRefusal) {
      log.warn('CDC WebSocket auth failed', { ip: peer, reason: secretRefusal });
      return refuseUpgrade(socket, 401);
    }
    cdcSocket.accept(request, socket, head);
  });
  return {
    server,
    close: () => {
      cdcSocket.close();
      server.close();
    },
  };
}
