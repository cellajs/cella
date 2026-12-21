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

/** Per-socket state tracked across upgrade, authorization, and frame handling. */
export interface SocketContext {
  userId: string;
  /** Unverified document reference from the Yjs token; use `doc` after authorization. */
  requested: YjsDocRef;
  /** Yjs token expiry timestamp in epoch ms; extended by Renewal frames. */
  expiresAt: number;
  /** Epoch ms of last accepted renewal, or 0 before the first. */
  renewedAt: number;
  /** Verified document reference from the entity row; null until authorized. */
  doc: YjsDocRef | null;
  /** True between relay Step1 and client Step2; incoming updates are dropped because Step2 carries them. */
  awaitingReply: boolean;
  /** True after the socket sends Step1; a second Step1 is rejected. */
  handshaken: boolean;
}

const statusText = { 400: 'Bad Request', 403: 'Forbidden', 429: 'Too Many Requests', 500: 'Internal Server Error' } as const;

/** WebSocket close codes and reasons when queued frame limits are exceeded. */
const queuedFrameRefusals = {
  socket: { code: 1011, reason: 'Too many queued frames' },
  part: { code: 1013, reason: 'Tenant at its part of queued frames' },
  whole: { code: 1013, reason: 'Relay at its whole of queued frames' },
} satisfies Record<Limit, { code: number; reason: string }>;

const appOrigin = new URL(appConfig.frontendUrl).origin;

/** Public signing key verifying Yjs tokens signed by the backend. */
const tokenVerifyKey = yjsTokenVerifyKey(env.YJS_TOKEN_PUBLIC_KEY);

/** Writes an HTTP error response and destroys the socket once flushed. */
function refuseUpgrade(socket: Duplex, status: keyof typeof statusText, reason: string): void {
  if (socket.destroyed) return;
  const body = JSON.stringify({ reason });
  socket.once('finish', () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status} ${statusText[status]}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
  );
}

/** Authorizes the socket against the live entity row and populates `ctx.doc` or closes the socket. */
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

/** Verifies a Renewal frame's Yjs token and extends `ctx.expiresAt`, closing on invalid or mismatched claims. */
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

/** Strips the `/yjs` reverse-proxy path prefix while preserving the query string. */
function stripYjsPrefix(url: string): string {
  if (url === servicePaths.yjs) return '/';
  return url.startsWith(`${servicePaths.yjs}/`) ? url.slice(servicePaths.yjs.length) : url;
}

/** Parses the request URL ignoring the Host header, or returns null if malformed. */
function parseTarget(req: IncomingMessage): URL | null {
  try {
    return new URL(stripYjsPrefix(req.url ?? '/'), 'http://relay.invalid');
  } catch {
    return null;
  }
}

/** Handles HTTP upgrade requests, guarding raw socket errors until `ws` owns the WebSocket. */
export function setupUpgradeHandler(server: WebSocketServer): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  return (req, socket, head) => {
    const onSocketError = () => socket.destroy();
    socket.on('error', onSocketError);
    let handedOver = false;
    const handOver = (onOpen: (ws: WebSocket) => void) => {
      if (socket.destroyed) return;
      handedOver = true;
      // Transfer error handling to `ws`; `onOpen` must register an 'error' listener immediately.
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

async function admitUpgrade(
  server: WebSocketServer,
  req: IncomingMessage,
  socket: Duplex,
  handOver: (onOpen: (ws: WebSocket) => void) => void,
): Promise<void> {
  // Enforce origin for browser clients (RFC 6455 §10.2); non-browser clients omit Origin.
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
    if (result.reason === 'expired') {
      log.debug('Yjs token expired');
    } else {
      log.warn('Yjs token verification failed', { reason: result.reason });
    }
    // Complete handshake before closing with TokenInvalid; browsers cannot read HTTP upgrade rejection codes.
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
    // Synchronous callback from `handleUpgrade`; no other socket could claim the slot first.
    if (takeSocket(tenantId, ws)) throw new Error(`A socket of tenant ${tenantId} lost its place during the upgrade`);
    ws.once('close', () => releaseSocket(tenantId, ws));
    const authorization = authorizeSocket(ws, ctx);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const closeAtExpiry = () => {
      const left = ctx.expiresAt - Date.now();
      if (left > 0) deadline = setTimeout(closeAtExpiry, left);
      else if (ws.readyState === ws.OPEN) ws.close(yjsCloseCodes.TokenInvalid, 'Token expired');
    };
    deadline = setTimeout(closeAtExpiry, Math.max(0, ctx.expiresAt - Date.now()));
    // Terminate sockets that fail to respond to periodic WebSocket pings.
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

/** Wires per-socket serial frame processing: authorizes first, joins the session, and drains queued updates on close. */
export function setupConnectionHandler(server: WebSocketServer): void {
  server.on('connection', (ws: WebSocket, ctx: SocketContext, authorization: Promise<void>) => {
    let joined: SocketContext['doc'] = null;
    let heldAwareness: Uint8Array | null = null;
    const relayAwareness = (doc: YjsDocRef, data: Uint8Array) => {
      applyFrame(ctx, doc, ws, data).catch((err) => {
        log.error(`Error handling awareness for ${docKey(ctx.requested)}`, { err });
      });
    };

    // Close on unhandled frame error; client reconnect will re-sync missing updates.
    const queue = createSerialQueue((err) => {
      log.error(`Error handling message for ${docKey(ctx.requested)}`, { err });
      if (ws.readyState === ws.OPEN) ws.close(1011, 'Frame handling failed');
    });
    void queue.enqueue(async () => {
      await authorization;
      const held = heldAwareness;
      heldAwareness = null;
      if (!ctx.doc || queue.closed || ws.readyState !== ws.OPEN) {
        queue.close();
        return;
      }
      sendPresence(joinCollab(ctx.doc, ws), ws);
      joined = ctx.doc;
      if (held) relayAwareness(joined, held);
    });

    const { tenantId } = ctx.requested;
    // `enqueue` never rejects, guaranteeing queued bytes are always released.
    const enqueueCharged = async (data: Uint8Array) => {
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
      // Ignore frames emitted by `ws` while closing.
      if (ws.readyState !== ws.OPEN) return;
      const messageType = peekMessageType(data);
      if (messageType === null) return refuseFrame(ctx.requested, ctx.userId, ws, 'Malformed frame');
      if (messageType === yjsMessageTypes.Renewal) return renewToken(ctx, ws, data);
      if (messageType === yjsMessageTypes.Awareness) {
        if (joined) relayAwareness(joined, data);
        else if (!queue.closed) heldAwareness = data;
        return;
      }
      // Enforce queued-frame memory caps; client reconnect re-syncs dropped frames.
      const refused = takeQueuedFrame(tenantId, ws, data.length);
      if (refused) {
        log.warn('Sync frame refused: queued frames at a limit', { tenantId, limit: refused, held: heldBy(tenantId) });
        ws.close(queuedFrameRefusals[refused].code, queuedFrameRefusals[refused].reason);
        return;
      }
      void enqueueCharged(data);
    };

    // Catch synchronous errors to avoid crashing the relay (or host API process under singleVM).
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
