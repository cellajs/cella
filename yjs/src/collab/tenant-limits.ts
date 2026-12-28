// review:unreviewed

import { tenantPartOf } from 'shared/tenant-part';
import { resourceLimits } from '../constants';
import type { CollabSocket } from './sessions';

const { relay, socket: socketLimits } = resourceLimits;

/** Which quota rejected an operation: the tenant's share (`part`) or relay-wide total (`whole`). */
type HeldLimit = 'part' | 'whole';

/** Quota scope exceeded: per-socket, per-tenant share, or relay-wide total. */
export type LimitScope = 'socket' | HeldLimit;

/** Buffered unsent bytes and queued incoming frame bytes tracked for one socket. */
interface SocketHold {
  unsentBytes: number;
  queuedBytes: number;
}

/** Resource usage tracked per tenant; empty entries are deleted. */
interface TenantHold {
  sockets: Map<CollabSocket, SocketHold>;
  unsentBytes: number;
  /** Outlives socket removal because queued tasks still drain after close. */
  queuedBytes: number;
}

const holdsByOrganization = new Map<string, TenantHold>();

let openSockets = 0;
/** Total queued bytes across all tenants, including per-frame overhead. */
let queuedBytes = 0;
let unsentBytes = 0;

function holdOf(organizationId: string): TenantHold {
  let hold = holdsByOrganization.get(organizationId);
  if (!hold) {
    hold = { sockets: new Map(), unsentBytes: 0, queuedBytes: 0 };
    holdsByOrganization.set(organizationId, hold);
  }
  return hold;
}

function forgetIfEmpty(organizationId: string, hold: TenantHold): void {
  if (hold.sockets.size === 0 && hold.queuedBytes === 0) holdsByOrganization.delete(organizationId);
}

/** Returns current socket, queued-byte, and unsent-byte usage for a tenant, or undefined if idle. */
export function heldBy(organizationId: string): { sockets: number; queuedBytes: number; unsentBytes: number } | undefined {
  const hold = holdsByOrganization.get(organizationId);
  return hold && { sockets: hold.sockets.size, queuedBytes: hold.queuedBytes, unsentBytes: hold.unsentBytes };
}

/** Returns the quota that another socket for `organizationId` would exceed, or null if allowed. */
export function socketLimit(organizationId: string): HeldLimit | null {
  if ((holdsByOrganization.get(organizationId)?.sockets.size ?? 0) >= tenantPartOf(relay.maxSockets)) return 'part';
  return openSockets >= relay.maxSockets ? 'whole' : null;
}

/** Reserves a socket slot for `organizationId`; returns null on success or the exceeded quota. */
export function takeSocket(organizationId: string, socket: CollabSocket): HeldLimit | null {
  const limit = socketLimit(organizationId);
  if (limit) return limit;
  holdOf(organizationId).sockets.set(socket, { unsentBytes: 0, queuedBytes: 0 });
  openSockets += 1;
  return null;
}

/** Releases a socket slot and its unsent bytes; no-op if untracked. */
export function releaseSocket(organizationId: string, socket: CollabSocket): void {
  const hold = holdOf(organizationId);
  const socketHold = hold.sockets.get(socket);
  if (socketHold) {
    hold.sockets.delete(socket);
    openSockets -= 1;
    hold.unsentBytes -= socketHold.unsentBytes;
    unsentBytes -= socketHold.unsentBytes;
  }
  forgetIfEmpty(organizationId, hold);
}

const chargedBytes = (frameBytes: number) => frameBytes + relay.queuedFrameOverheadBytes;

/**
 * Reserves queued-frame bytes for a socket; returns null on success or the exceeded quota.
 * @throws If the socket has no reserved slot.
 */
export function takeQueuedFrame(organizationId: string, socket: CollabSocket, frameBytes: number): LimitScope | null {
  const hold = holdsByOrganization.get(organizationId);
  const socketHold = hold?.sockets.get(socket);
  if (!hold || !socketHold) throw new Error(`A socket of organization ${organizationId} that holds no place queued a frame`);
  const bytes = chargedBytes(frameBytes);
  if (socketHold.queuedBytes + bytes > socketLimits.maxQueuedBytes) return 'socket';
  if (hold.queuedBytes + bytes > tenantPartOf(relay.maxQueuedBytes)) return 'part';
  if (queuedBytes + bytes > relay.maxQueuedBytes) return 'whole';
  socketHold.queuedBytes += bytes;
  hold.queuedBytes += bytes;
  queuedBytes += bytes;
  return null;
}

/** Releases bytes reserved by `takeQueuedFrame` after the task runs or is skipped. */
export function releaseQueuedFrame(organizationId: string, socket: CollabSocket, frameBytes: number): void {
  const bytes = chargedBytes(frameBytes);
  const hold = holdOf(organizationId);
  const socketHold = hold.sockets.get(socket);
  if (socketHold) socketHold.queuedBytes -= bytes;
  hold.queuedBytes -= bytes;
  queuedBytes -= bytes;
  forgetIfEmpty(organizationId, hold);
}

/** Reserves unsent bytes for a socket and returns the `ws.send` callback that releases them. */
export function chargeUnsent(organizationId: string, socket: CollabSocket, bytes: number): () => void {
  const hold = holdsByOrganization.get(organizationId);
  const socketHold = hold?.sockets.get(socket);
  if (!hold || !socketHold) return () => undefined;
  socketHold.unsentBytes += bytes;
  hold.unsentBytes += bytes;
  unsentBytes += bytes;
  return () => {
    // Skip if `releaseSocket` already reclaimed this socket's unsent bytes.
    if (hold.sockets.get(socket) !== socketHold) return;
    socketHold.unsentBytes -= bytes;
    hold.unsentBytes -= bytes;
    unsentBytes -= bytes;
  };
}

interface UnsentHolder {
  organizationId: string;
  socket: CollabSocket;
  limit: HeldLimit;
  unsentBytes: number;
}

function largestHolder(organizationId: string, hold: TenantHold, limit: HeldLimit): UnsentHolder | null {
  let largest: UnsentHolder | null = null;
  for (const [socket, socketHold] of hold.sockets) {
    if (socketHold.unsentBytes > (largest?.unsentBytes ?? 0)) largest = { organizationId, socket, limit, unsentBytes: socketHold.unsentBytes };
  }
  return largest;
}

/** Returns the largest unsent-byte holder to terminate before sending `frameBytes`, or null if within limits. */
export function unsentHolderToEnd(organizationId: string, frameBytes: number): UnsentHolder | null {
  const hold = holdsByOrganization.get(organizationId);
  if (hold && hold.unsentBytes + frameBytes > tenantPartOf(relay.maxUnsentBytes)) {
    const holder = largestHolder(organizationId, hold, 'part');
    if (holder) return holder;
  }
  if (unsentBytes + frameBytes <= relay.maxUnsentBytes) return null;
  let top: [string, TenantHold] | null = null;
  for (const entry of holdsByOrganization) if (entry[1].unsentBytes > (top?.[1].unsentBytes ?? 0)) top = entry;
  return top && largestHolder(top[0], top[1], 'whole');
}
