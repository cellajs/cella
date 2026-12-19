// review:unreviewed

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { URL } from 'node:url';
import * as decoding from 'lib0/decoding';
import { appConfig, MissingAncestorError, servicePaths, type YjsDocRef } from 'shared';
import { yjsCloseCodes, yjsMessageTypes } from 'shared/documents/yjs-protocol';
import { verifyYjsToken, yjsTokenVerifyKey } from 'shared/documents/yjs-token';
import type { WebSocket, WebSocketServer } from 'ws';
import { applyFrame, peekMessageType, refuseFrame, removeSocket, sendPresence } from '../collab/relay';
import { joinCollab } from '../collab/sessions';
import { heldBy, type Limit, releaseQueuedFrame, releaseSocket, socketLimit, takeQueuedFrame, takeSocket } from '../collab/tenant-parts';
import { docKey, resourceLimits } from '../constants';
import { authorizeDocument } from '../data/permissions';
import { env } from '../env';
import { log } from '../lib/pino';
import { createSerialQueue } from '../lib/serial-queue';
import { checkConnectionRate } from './rate-limiter';

/** Until access is authorized against the entity row, the socket relays nothing and its sync frames wait. */
export interface SocketContext {
  /** The user its token names. */
  userId: string;
  /** The document its token asks for. */
  requested: YjsDocRef;
  /** When the socket closes, epoch ms: its token's expiry, which a renewal moves. */
  expiresAt: number;
  /** When the socket last had a renewal accepted, epoch ms; 0 before its first. */
  renewedAt: number;
  /**
   * The document as its entity row states it; null until authorization read that row.
   * Only this value, never `requested`, reaches storage or a session.
   */
  doc: YjsDocRef | null;
  /** True from the relay's Step1 to the socket's Step2: client updates are dropped, since the reply carries them. */
  awaitingReply: boolean;
  /** True once the socket sent its Step1: y-websocket sends one per socket, and a second is refused. */
  handshaken: boolean;
}

const statusText = { 400: 'Bad Request', 403: 'Forbidden', 429: 'Too Many Requests', 500: 'Internal Server Error' } as const;

/** How a sync frame that finds no room in its socket's queue, its tenant's part or the relay's whole closes the socket. */
const queuedFrameRefusals = {
  socket: { code: 1011, reason: 'Too many queued frames' },
  part: { code: 1013, reason: 'Tenant at its part of queued frames' },
  whole: { code: 1013, reason: 'Relay at its whole of queued frames' },
} satisfies Record<Limit, { code: number; reason: string }>;

/** The one origin whose pages may open a socket: the app's. */
const appOrigin = new URL(appConfig.frontendUrl).origin;

/** The public half of the backend's signing key: the relay can check a token, never mint one. */
const tokenVerifyKey = yjsTokenVerifyKey(env.YJS_TOKEN_PUBLIC_KEY);

/**
 * Answers with an HTTP error and destroys the socket once flushed: a peer that never closes cannot hold it open.
 * A browser reads no code from a refused upgrade: a refusal the client must react to closes after the handshake.
 */
function refuseUpgrade(socket: Duplex, status: keyof typeof statusText, reason: string): void {
  if (socket.destroyed) return;
  const body = JSON.stringify({ reason });
  socket.once('finish', () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status} ${statusText[status]}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
  );
}

/** Authorizes the user against the entity row in-process, through the shared permission engine. */
async function authorizeSocket(ws: WebSocket, ctx: SocketContext): Promise<void> {
  try {
    const verdict = await authorizeDocument(ctx.userId, ctx.requested);
    if (ws.readyState !== ws.OPEN) return;
    if (verdict === 'deleted') {
      log.info(`Entity deleted for ${docKey(ctx.requested)}`);
      ws.close(yjsCloseCodes.EntityDeleted, 'Entity deleted');
      return;
    }
    if (verdict === 'denied') {
      log.warn(`Entity access denied for ${docKey(ctx.requested)}`);
      ws.close(yjsCloseCodes.AccessDenied, 'Access denied');
      return;
    }
    ctx.doc = verdict.doc;
    log.debug(`Socket authorized for ${docKey(ctx.requested)}`, { userId: ctx.userId });
  } catch (err) {
    if (ws.readyState !== ws.OPEN) return;
    if (err instanceof MissingAncestorError) {
      log.warn(`Entity missing required ancestor for ${docKey(ctx.requested)}`, { missingChannel: err.missingChannel, missingKey: err.missingKey });
      ws.close(yjsCloseCodes.BadRequest, 'Missing entity ancestor');
      return;
    }
    log.error(`Socket authorization failed for ${docKey(ctx.requested)}`, { err });
    ws.close(yjsCloseCodes.Unavailable, 'Authorization unavailable');
  }
}

/** Moves the deadline to a fresh token's expiry; the token route issues no token to a user whose access ended. */
function renewToken(ctx: SocketContext, ws: WebSocket, data: Uint8Array): void {
  const receivedAt = Date.now();
  if (receivedAt - ctx.renewedAt < resourceLimits.socket.renewalGapMs) return;
  let token: string;
  try {
    const decoder = decoding.createDecoder(data);
    decoding.readVarUint(decoder);
    token = decoding.readVarString(decoder);
  } catch {
    refuseFrame(ctx.requested, ctx.userId, ws, 'Malformed renewal');
    return;
  }
  const result = verifyYjsToken(token, tokenVerifyKey);
  const { requested } = ctx;
  const claims = result.ok ? result.payload : null;
  if (
    claims?.userId === ctx.userId &&
    claims.entityType === requested.entityType &&
    claims.entityId === requested.entityId &&
    claims.tenantId === requested.tenantId &&
    claims.organizationId === requested.organizationId
  ) {
    ctx.expiresAt = Math.max(ctx.expiresAt, claims.exp);
    ctx.renewedAt = receivedAt;
    return;
  }
  if (!result.ok && result.reason === 'expired') log.debug('Yjs token in a renewal expired');
  else log.warn(`Yjs token in a renewal refused for ${docKey(requested)}`, { userId: ctx.userId, reason: result.ok ? 'mismatch' : result.reason });
  ws.close(yjsCloseCodes.TokenInvalid, 'Invalid or expired token');
}

/** Strips the `/yjs` prefix the load balancer keeps on the app origin; the query string survives. */
function stripYjsPrefix(url: string): string {
  if (url === servicePaths.yjs) return '/';
  return url.startsWith(`${servicePaths.yjs}/`) ? url.slice(servicePaths.yjs.length) : url;
}

/** Parses the request target, ignoring the Host header; null when the target is no valid URL. */
function parseTarget(req: IncomingMessage): URL | null {
  try {
    return new URL(stripYjsPrefix(req.url ?? '/'), 'http://relay.invalid');
  } catch {
    return null;
  }
}

/** Before `ws` takes the socket, this handler alone listens for its errors: an uncaught 'error' ends the process. */
export function setupUpgradeHandler(server: WebSocketServer): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  return (req, socket, head) => {
    const onSocketError = () => socket.destroy();
    socket.on('error', onSocketError);
    let handedOver = false;
    const handOver = (onOpen: (ws: WebSocket) => void) => {
      if (socket.destroyed) return;
      handedOver = true;
      // `ws` listens for socket errors from here; `onOpen` must add an 'error' listener before `ws` parses a frame.
      socket.off('error', onSocketError);
      server.handleUpgrade(req, socket, head, onOpen);
    };
    admitUpgrade(server, req, socket, handOver).catch((err) => {
      log.error('WS upgrade failed', { err });
      if (handedOver) socket.destroy();
      else refuseUpgrade(socket, 500, 'Upgrade failed');
    });
  };
}

/** The upgrade's checks in order; every refusal ends the connection. */
async function admitUpgrade(
  server: WebSocketServer,
  req: IncomingMessage,
  socket: Duplex,
  handOver: (onOpen: (ws: WebSocket) => void) => void,
): Promise<void> {
  // A browser names the page that opens the socket (RFC 6455 §10.2); a client outside a browser sends no Origin.
  const { origin } = req.headers;
  if (origin !== undefined && origin !== appOrigin) {
    log.warn('WS upgrade from another origin', { origin: origin.slice(0, 200) });
    refuseUpgrade(socket, 403, 'Origin not allowed');
    return;
  }

  const url = parseTarget(req);
  if (!url) {
    log.warn('WS upgrade with a malformed request target');
    refuseUpgrade(socket, 400, 'Malformed request');
    return;
  }
  const token = url.searchParams.get('token');
  if (!token) {
    log.warn('WS upgrade without a token');
    refuseUpgrade(socket, 400, 'Missing token');
    return;
  }

  const result = verifyYjsToken(token, tokenVerifyKey);
  if (!result.ok) {
    // Expiry is routine on a long-lived editor socket; a bad signature points at a mismatched key pair or tampering.
    if (result.reason === 'expired') {
      log.debug('Yjs token expired');
    } else {
      log.warn('Yjs token verification failed', { reason: result.reason });
    }
    // The client renews its token on this close; y-websocket 3 counts every closed connection towards its backoff.
    handOver((ws) => {
      ws.on('error', (err) => log.debug('WS error', { err }));
      ws.close(yjsCloseCodes.TokenInvalid, 'Invalid or expired token');
    });
    return;
  }
  const payload = result.payload;

  const entityId = url.pathname.replace(/^\/+/, '');

  if (!entityId) {
    refuseUpgrade(socket, 400, 'Missing entityId');
    return;
  }

  // A token names one document: it opens no other.
  if (payload.entityId !== entityId) {
    log.warn('Token entityId mismatch', { tokenEntity: payload.entityId, requestedEntity: entityId });
    refuseUpgrade(socket, 403, 'Token not valid for this entity');
    return;
  }

  const allowed = await checkConnectionRate(payload.userId);
  if (!allowed) {
    refuseUpgrade(socket, 429, 'Too many connections');
    return;
  }

  const ctx: SocketContext = {
    userId: payload.userId,
    requested: {
      entityType: payload.entityType,
      entityId: payload.entityId,
      tenantId: payload.tenantId,
      organizationId: payload.organizationId,
    },
    expiresAt: payload.exp,
    renewedAt: 0,
    doc: null,
    awaitingReply: false,
    handshaken: false,
  };

  // A peer that reset the connection while the limiter answered is already gone.
  if (socket.destroyed) return;
  const { tenantId } = ctx.requested;
  const socketsFull = socketLimit(tenantId);
  if (socketsFull) {
    log.warn('WS upgrade refused: open sockets at a limit', { tenantId, limit: socketsFull, held: heldBy(tenantId) });
    refuseUpgrade(socket, 429, 'Too many open sockets');
    return;
  }
  log.info(`Connection accepted for ${docKey(ctx.requested)}`, { userId: ctx.userId, tenantId });
  handOver((ws) => {
    // `handleUpgrade` calls back in the turn of the check above: no other socket took the place since.
    if (takeSocket(tenantId, ws)) throw new Error(`A socket of tenant ${tenantId} lost its place during the upgrade`);
    ws.once('close', () => releaseSocket(tenantId, ws));
    // Awaited as the first task of the socket's queue, so no sync frame runs before it settles.
    const authorization = authorizeSocket(ws, ctx);
    // The socket lives no longer than its latest token.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const closeAtExpiry = () => {
      const left = ctx.expiresAt - Date.now();
      if (left > 0) deadline = setTimeout(closeAtExpiry, left);
      else if (ws.readyState === ws.OPEN) ws.close(yjsCloseCodes.TokenInvalid, 'Token expired');
    };
    deadline = setTimeout(closeAtExpiry, Math.max(0, ctx.expiresAt - Date.now()));
    // A peer that vanished without closing raises nothing on its socket: a socket that answers no ping is ended.
    let answered = true;
    ws.on('pong', () => {
      answered = true;
    });
    const heartbeat = setInterval(() => {
      if (!answered) return ws.terminate();
      answered = false;
      ws.ping();
    }, resourceLimits.socket.pingIntervalMs);
    ws.once('close', () => {
      clearTimeout(deadline);
      clearInterval(heartbeat);
    });
    server.emit('connection', ws, ctx, authorization);
  });
}

/**
 * A socket's sync frames run in arrival order after its authorization: no frame applies before access is known.
 * The socket joins its session, and receives its peers' frames, only once authorized.
 * A joined socket's queue drains before it leaves the session: updates sent just before closing still reach the log.
 */
export function setupConnectionHandler(server: WebSocketServer): void {
  server.on('connection', (ws: WebSocket, ctx: SocketContext, authorization: Promise<void>) => {
    let joined: SocketContext['doc'] = null;
    let heldAwareness: Uint8Array | null = null;
    const relayAwareness = (doc: YjsDocRef, data: Uint8Array) => {
      applyFrame(ctx, doc, ws, data).catch((err) => {
        log.error(`Error handling awareness for ${docKey(ctx.requested)}`, { err });
      });
    };

    // A failed frame may be missing from the log: the client's next handshake uploads what the relay lacks.
    const queue = createSerialQueue((err) => {
      log.error(`Error handling message for ${docKey(ctx.requested)}`, { err });
      if (ws.readyState === ws.OPEN) ws.close(1011, 'Frame handling failed');
    });
    void queue.enqueue(async () => {
      await authorization;
      const held = heldAwareness;
      heldAwareness = null;
      // Denied, failed or closed during authorization: queued frames must never apply, and the socket never joins.
      if (!ctx.doc || queue.closed || ws.readyState !== ws.OPEN) {
        queue.close();
        return;
      }
      sendPresence(joinCollab(ctx.doc, ws), ws);
      joined = ctx.doc;
      if (held) relayAwareness(joined, held);
    });

    const { tenantId } = ctx.requested;
    // `enqueue` resolves whether the task ran or the queue closed, and never rejects: the frame's bytes are released either way.
    const enqueueCharged = async (data: Uint8Array) => {
      // The join is the queue's first task, and a refused socket's queue closes before any frame runs.
      await queue.enqueue(() => (joined ? applyFrame(ctx, joined, ws, data) : undefined));
      releaseQueuedFrame(tenantId, ws, data.length);
    };

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      heldAwareness = null;
      const doc = joined;
      if (!doc) {
        queue.close();
        return;
      }
      void queue.enqueue(() => {
        joined = null;
        removeSocket(doc, ws);
      });
    };

    const receive = (data: Uint8Array) => {
      // ws still emits frames that arrive while the socket closes: none reach the document or its peers.
      if (ws.readyState !== ws.OPEN) return;
      const messageType = peekMessageType(data);
      if (messageType === null) return refuseFrame(ctx.requested, ctx.userId, ws, 'Malformed frame');
      if (messageType === yjsMessageTypes.Renewal) return renewToken(ctx, ws, data);
      if (messageType === yjsMessageTypes.Awareness) {
        if (joined) relayAwareness(joined, data);
        else if (!queue.closed) heldAwareness = data;
        return;
      }
      // Bounds memory behind a slow authorization or database call; the client's next handshake carries the frames this close drops.
      const refused = takeQueuedFrame(tenantId, ws, data.length);
      if (refused) {
        log.warn('Sync frame refused: queued frames at a limit', { tenantId, limit: refused, held: heldBy(tenantId) });
        ws.close(queuedFrameRefusals[refused].code, queuedFrameRefusals[refused].reason);
        return;
      }
      void enqueueCharged(data);
    };

    // An exception out of a socket listener is uncaught and ends the process, under singleVM the whole API.
    ws.on('message', (rawData: Buffer) => {
      try {
        receive(new Uint8Array(rawData));
      } catch (err) {
        log.error(`Frame handling failed for ${docKey(ctx.requested)}`, { err });
        ws.close(1011, 'Frame handling failed');
      }
    });

    ws.on('close', cleanup);

    ws.on('error', (err) => {
      log.error(`WebSocket error for ${docKey(ctx.requested)}`, { err });
      cleanup();
    });
  });
}
