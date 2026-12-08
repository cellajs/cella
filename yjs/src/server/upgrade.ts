import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { URL } from 'node:url';
import * as decoding from 'lib0/decoding';
import { appConfig, MissingAncestorError, type YjsDocScope } from 'shared';
import { yjsCloseCodes, yjsMessageTypes } from 'shared/documents/yjs-protocol';
import type { WebSocket, WebSocketServer } from 'ws';
import { docKey, yjsPendingQueueCap, yjsPingIntervalMs } from '../constants';
import { authorizeDocument } from '../data/permissions';
import { log } from '../lib/pino';
import { createSerialQueue } from '../lib/serial-queue';
import { handleLeave, handleMessage, peekMessageType, refuseFrame, sendPresence } from '../sync/relay';
import { joinCollab } from '../sync/session-manager';
import { verifyToken } from './auth';
import { stripYjsPrefix } from './path-prefix';
import { checkConnectionRate } from './rate-limiter';

/**
 * One socket's context. Until the user's access is authorized against the entity row, the socket's sync frames wait in
 * its queue and it relays nothing.
 */
export interface SocketContext {
  /** The user its token names. */
  userId: string;
  /** The document its token asks for. */
  requested: YjsDocScope;
  /** When the socket closes, epoch ms: its token's expiry, which a renewal moves. */
  expiresAt: number;
  /**
   * The document as its entity row states it, null until authorization read that row. Only a scope read from the row
   * reaches storage or a session: it is the session key, the tenant its rows are stored and read under, and the scope
   * materialize writes in.
   */
  scope: YjsDocScope | null;
  /**
   * True from the relay's Step1 until the socket's Step2 answers it: an update sent meanwhile is dropped, since the
   * reply carries it and its document may be one the client is about to drop.
   */
  awaitingReply: boolean;
}

const statusText = { 400: 'Bad Request', 403: 'Forbidden', 429: 'Too Many Requests', 500: 'Internal Server Error' } as const;

/** The one origin whose pages may open a socket: the app's. */
const appOrigin = new URL(appConfig.frontendUrl).origin;

/**
 * Rejects at the HTTP level for malformed requests (400), a page of another origin or a token for another document
 * (403), rate limits (429) and an error in the handler (500), then destroys the socket once the answer is flushed, as
 * `ws` does for its own refusals: a peer that never closes cannot hold it open. A browser cannot read the body or code
 * of a failed upgrade and sees close 1006, so anything the client must react to (an expired token) closes after the
 * handshake.
 */
function rejectUpgrade(socket: Duplex, status: keyof typeof statusText, reason: string): void {
  if (socket.destroyed) return;
  const body = JSON.stringify({ reason });
  socket.once('finish', () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status} ${statusText[status]}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
  );
}

/**
 * Authorizes the socket's user against the entity row after the connection is established, locally through the shared
 * permission engine; on success the socket takes the row's scope, on failure it is disconnected and its queued sync
 * frames never run. A deleted entity closes with 4410, a refusal with 4003: close frames on the open socket, since a
 * browser reads no code from a refused upgrade.
 */
async function verifyEntityAccess(ws: WebSocket, ctx: SocketContext): Promise<void> {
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
    ctx.scope = verdict.scope;
    log.debug(`Entity verified for ${docKey(ctx.requested)}`, { userId: ctx.userId });
  } catch (err) {
    if (ws.readyState !== ws.OPEN) return;
    if (err instanceof MissingAncestorError) {
      log.warn(`Entity missing required ancestor for ${docKey(ctx.requested)}`, { missingChannel: err.missingChannel, missingKey: err.missingKey });
      ws.close(yjsCloseCodes.BadRequest, 'Missing entity ancestor');
      return;
    }
    log.error(`Entity verify failed for ${docKey(ctx.requested)}`, { err });
    ws.close(yjsCloseCodes.Unavailable, 'Authorization unavailable');
  }
}

/**
 * Moves the socket's deadline to the expiry of a fresh token, which the client fetched from the token route. That route
 * runs every check the backend decides by: a user whose access ended gets no token, and the socket closes at the expiry
 * it holds. A token that does not verify, or names another user or document, closes the socket with `TokenInvalid`, and
 * the client reconnects through the upgrade's checks.
 */
function renewToken(ctx: SocketContext, ws: WebSocket, data: Uint8Array): void {
  let token: string;
  try {
    const decoder = decoding.createDecoder(data);
    decoding.readVarUint(decoder);
    token = decoding.readVarString(decoder);
  } catch {
    refuseFrame(ctx.requested, ctx.userId, ws, 'Malformed renewal');
    return;
  }
  const result = verifyToken(token);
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
    return;
  }
  if (!result.ok && result.reason === 'expired') log.debug('WS renewal token expired');
  else log.warn(`WS renewal token refused for ${docKey(requested)}`, { userId: ctx.userId, reason: result.ok ? 'mismatch' : result.reason });
  ws.close(yjsCloseCodes.TokenInvalid, 'Invalid or expired token');
}

/** Parses the request target; the Host header plays no part, so only the path and query decide. Null when no URL can hold it. */
function parseTarget(req: IncomingMessage): URL | null {
  try {
    return new URL(stripYjsPrefix(req.url ?? '/'), 'http://relay.invalid');
  } catch {
    return null;
  }
}

/**
 * Validates the token, then accepts the connection until its latest token expires; entity-level access is verified
 * asynchronously while sync frames wait in the socket's queue and the socket stays outside the document.
 * Until `ws` takes the socket over, nothing else listens for its errors: a peer resetting the connection mid-handshake
 * would raise an uncaught 'error', which ends the process, under singleVM the whole API. So the handler's own
 * listener destroys the socket, and a failure anywhere in the handler answers and ends the connection.
 */
export function setupUpgradeHandler(server: WebSocketServer): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  return (req, socket, head) => {
    const onSocketError = () => socket.destroy();
    socket.on('error', onSocketError);
    let handedOver = false;
    const handOver = (onOpen: (ws: WebSocket) => void) => {
      if (socket.destroyed) return;
      handedOver = true;
      // `ws` listens for the socket's errors from here on, and re-emits a bad frame's error on the WebSocket, which
      // must have a listener before `ws` parses any frame: `onOpen` adds one before it returns.
      socket.off('error', onSocketError);
      server.handleUpgrade(req, socket, head, onOpen);
    };
    admitUpgrade(server, req, socket, handOver).catch((err) => {
      log.error('WS upgrade failed', { err });
      if (handedOver) socket.destroy();
      else rejectUpgrade(socket, 500, 'Upgrade failed');
    });
  };
}

/** The upgrade's checks in order; every refusal ends the connection, and an accepted socket goes to `handOver`. */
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
    rejectUpgrade(socket, 403, 'Origin not allowed');
    return;
  }

  const url = parseTarget(req);
  if (!url) {
    log.warn('WS upgrade with a malformed request target');
    rejectUpgrade(socket, 400, 'Malformed request');
    return;
  }
  const token = url.searchParams.get('token');
  if (!token) {
    log.warn('WS upgrade without a token');
    rejectUpgrade(socket, 400, 'Missing token');
    return;
  }

  const result = verifyToken(token);
  if (!result.ok) {
    // Expiry is routine on a long-lived editor socket, so it logs at debug; a bad signature points at a mismatched key
    // pair or tampering and warns.
    if (result.reason === 'expired') {
      log.debug('WS token expired');
    } else {
      log.warn('WS token verification failed', { reason: result.reason });
    }
    // Closed after the handshake so the browser sees 4001, refreshes its token and reconnects; y-websocket 3 counts
    // every closed connection towards its backoff, so no tight loop.
    handOver((ws) => {
      ws.on('error', (err) => log.debug('WS error', { err }));
      ws.close(yjsCloseCodes.TokenInvalid, 'Invalid or expired token');
    });
    return;
  }
  const payload = result.payload;

  const entityId = url.pathname.replace(/^\/+/, '');

  if (!entityId) {
    rejectUpgrade(socket, 400, 'Missing entityId');
    return;
  }

  // A token names one document: it opens no other.
  if (payload.entityId !== entityId) {
    log.warn('Token entityId mismatch', { tokenEntity: payload.entityId, requestedEntity: entityId });
    rejectUpgrade(socket, 403, 'Token not valid for this entity');
    return;
  }

  const allowed = await checkConnectionRate(payload.userId);
  if (!allowed) {
    rejectUpgrade(socket, 429, 'Too many connections');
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
    scope: null,
    awaitingReply: false,
  };

  // A peer that reset the connection while the limiter answered is already gone.
  if (socket.destroyed) return;
  log.info(`Connection accepted for ${docKey(ctx.requested)}`, { userId: ctx.userId, tenantId: payload.tenantId });
  handOver((ws) => {
    // Awaited as the first task of the socket's queue, so no sync frame runs before it settles.
    const verification = verifyEntityAccess(ws, ctx);
    // The socket lives no longer than its latest token: a user whose access was revoked gets no fresh one to renew with.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const closeAtExpiry = () => {
      const left = ctx.expiresAt - Date.now();
      if (left > 0) deadline = setTimeout(closeAtExpiry, left);
      else if (ws.readyState === ws.OPEN) ws.close(yjsCloseCodes.TokenInvalid, 'Token expired');
    };
    deadline = setTimeout(closeAtExpiry, Math.max(0, ctx.expiresAt - Date.now()));
    // A peer that vanished without closing raises nothing on its socket: one that answers no ping is ended.
    let answered = true;
    ws.on('pong', () => {
      answered = true;
    });
    const heartbeat = setInterval(() => {
      if (!answered) return ws.terminate();
      answered = false;
      ws.ping();
    }, yjsPingIntervalMs);
    ws.once('close', () => {
      clearTimeout(deadline);
      clearInterval(heartbeat);
    });
    server.emit('connection', ws, ctx, verification);
  });
}

/**
 * Sync frames from one socket run one at a time in arrival order through a serial queue whose
 * first task awaits the socket's entity verification and then joins the document: nothing is
 * applied, and no peer frame is received, before access is known, and a burst of keystrokes can
 * never interleave. Awareness bypasses the queue and is relayed only for a joined socket; a renewal bypasses it too. A new
 * editor sees its peers' cursors and they see its own at once: the join sends the socket the
 * presence its session holds and relays the latest frame it sent before.
 * Closing an unjoined socket drops whatever has not started. A joined socket's queue drains first,
 * so updates it sent just before closing still reach the log, and then it leaves the session,
 * whose other sockets drop the presence it held.
 */
export function setupConnectionHandler(server: WebSocketServer): void {
  server.on('connection', (ws: WebSocket, ctx: SocketContext, verification: Promise<void>) => {
    let joined: SocketContext['scope'] = null;
    let heldAwareness: Uint8Array | null = null;
    const relayAwareness = (scope: YjsDocScope, data: Uint8Array) => {
      handleMessage(ctx, scope, ws, data).catch((err) => {
        log.error(`Error handling awareness for ${docKey(ctx.requested)}`, { err });
      });
    };

    // A frame whose handling failed may not be logged and gets no `Saved`: the socket closes, and the client's next
    // handshake uploads what the relay lacks.
    const queue = createSerialQueue((err) => {
      log.error(`Error handling message for ${docKey(ctx.requested)}`, { err });
      if (ws.readyState === ws.OPEN) ws.close(1011, 'Frame handling failed');
    });
    void queue.enqueue(async () => {
      await verification;
      const held = heldAwareness;
      heldAwareness = null;
      // Denied, failed or closed during verification: queued frames must never apply, and the socket never joins.
      if (!ctx.scope || queue.closed || ws.readyState !== ws.OPEN) {
        queue.close();
        return;
      }
      sendPresence(joinCollab(ctx.scope, ws), ws);
      joined = ctx.scope;
      if (held) relayAwareness(joined, held);
    });

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      heldAwareness = null;
      const scope = joined;
      if (!scope) {
        queue.close();
        return;
      }
      void queue.enqueue(() => {
        joined = null;
        handleLeave(scope, ws);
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
      // Bounds memory while a slow verification holds the queue; a verified socket is not capped. A frame dropped here
      // gets no `Saved`, so the socket closes, and the client's next handshake carries what it held.
      if (!ctx.scope && queue.size >= yjsPendingQueueCap) {
        if (ws.readyState === ws.OPEN) ws.close(1011, 'Too many frames before verification');
        return;
      }
      // The join is the queue's first task, and a refused socket's queue closes before any frame runs.
      void queue.enqueue(() => (joined ? handleMessage(ctx, joined, ws, data) : undefined));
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
