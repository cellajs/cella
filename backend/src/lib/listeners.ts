// review:unreviewed

import { type IncomingMessage, STATUS_CODES } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { type ServerType, serve } from '@hono/node-server';
import { Hono } from 'hono';
import { listenHost } from 'shared/service/listen-host';
import type { Env } from '#/core/context';
import { cdcSecretRejection, cdcSocket } from '#/lib/cdc-socket';
import { appErrorHandler } from '#/lib/error-handler';
import { healthEndpoint } from '#/lib/health';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { setRequestId } from '#/middlewares/request-id';
import { instrumentRequest } from '#/middlewares/request-middlewares';
import { yjsInternalHandlers } from '#/modules/yjs/yjs-internal-handlers';
import { isPublicPeer } from '#/utils/ip-subnet';
import { log, runWithLogContext } from '#/utils/logger';

type FetchHandler = (request: Request) => Response | Promise<Response>;

interface ListenOpts {
  port: number;
  hostname?: string;
}

/** Public HTTP listener: attaches no upgrade handler; `/internal/*` returns 404 in any encoding. */
export function servePublic(
  { fetch, port, hostname = listenHost() }: ListenOpts & { fetch: FetchHandler },
  onListening?: (info: AddressInfo) => void,
): ServerType {
  return serve({ fetch, hostname, port, serverOptions: { keepAlive: true, keepAliveTimeout: 30_000, requestTimeout: 30_000 } }, onListening);
}

/** The internal listener's routes; `serveInternal` admits the CDC socket's upgrade under the same source policy. */
export const internalEndpoints = new Hono<Env>();
// Mounted before source rejection to give rejected requests a server span.
internalEndpoints.use('*', instrumentRequest);
internalEndpoints.use('*', async (ctx, next) => {
  // A request that reaches the app without its node connection (`app.fetch` in-process) has no peer to admit.
  const peer = ctx.env?.incoming?.socket?.remoteAddress;
  const rejection = internalSourceRejection(peer);
  if (!rejection) return next();
  log.warn('Internal listener rejected a request', { ip: peer, reason: rejection });
  return ctx.body(null, 403);
});

/**
 * Rejects public peers before routes check secrets: an accidentally exposed port still serves private peers only.
 * Ignores forwarding headers: the internal load balancer ACL decides reachability.
 */
function internalSourceRejection(remoteAddress: string | undefined): string | undefined {
  if (!remoteAddress) return 'no peer address';
  return isPublicPeer(remoteAddress) ? 'public address' : undefined;
}

internalEndpoints.use('*', setRequestId);
// A relay route's write records this request as its source.
internalEndpoints.use('*', (ctx, next) => runWithLogContext(ctx, () => next()));
internalEndpoints.use('*', dynamicBodyLimit);
internalEndpoints.route('/', healthEndpoint);
internalEndpoints.route('/internal/yjs', yjsInternalHandlers);
internalEndpoints.onError(appErrorHandler);

const cdcPath = '/internal/cdc';

/** Compares the raw target: a normalized path would let a proxy alias `/api/%2e%2e/internal/cdc` to the socket. */
export function isCdcUpgradePath(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const queryStart = rawUrl.indexOf('?');
  return (queryStart === -1 ? rawUrl : rawUrl.slice(0, queryStart)) === cdcPath;
}

/** The internal listener admits private-network and loopback peers only, and each route still checks its own secret. */
export function serveInternal(
  { port, hostname = listenHost() }: ListenOpts,
  onListening?: (info: AddressInfo) => void,
): { server: ServerType; close: () => void } {
  const server = serve({ fetch: internalEndpoints.fetch, hostname, port }, onListening);
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const peer = request.socket.remoteAddress;
    if (!isCdcUpgradePath(request.url)) return rejectUpgrade(socket, 404);
    const sourceRejection = internalSourceRejection(peer);
    if (sourceRejection) {
      log.warn('Internal listener rejected an upgrade', { ip: peer, reason: sourceRejection });
      return rejectUpgrade(socket, 403);
    }
    const secretRejection = cdcSecretRejection(request.headers['x-cdc-secret']);
    if (secretRejection) {
      log.warn('CDC WebSocket auth failed', { ip: peer, reason: secretRejection });
      return rejectUpgrade(socket, 401);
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

function rejectUpgrade(socket: Duplex, status: 401 | 403 | 404): void {
  socket.write(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n\r\n`);
  socket.destroy();
}
