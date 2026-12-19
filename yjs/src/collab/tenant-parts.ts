// review:unreviewed

import { tenantPartOf } from 'shared/tenant-part';
import { resourceLimits } from '../constants';
import type { CollabSocket } from './sessions';

const { relay, socket: socketLimits } = resourceLimits;

/** Which limit refuses: the tenant's part (`part`) or what all tenants on the relay hold together (`whole`). */
type HeldLimit = 'part' | 'whole';

/** A socket also passes a limit of its own (`socket`). */
export type Limit = 'socket' | HeldLimit;

/** What one socket holds: bytes sent to it that have not left the process, and charged bytes of its queued frames. */
interface SocketHold {
  unsentBytes: number;
  queuedBytes: number;
}

/** What one tenant holds of the relay; a tenant that holds nothing has no entry. */
interface TenantHold {
  sockets: Map<CollabSocket, SocketHold>;
  unsentBytes: number;
  /** Outlives a socket's place: its queue runs on after its close. */
  queuedBytes: number;
}

const holdsByTenant = new Map<string, TenantHold>();

/** All tenants' open sockets. */
let openSockets = 0;
/** All tenants' queued bytes, overhead included. */
let queuedBytes = 0;
/** All tenants' unsent bytes. */
let unsentBytes = 0;

function holdOf(tenantId: string): TenantHold {
  let hold = holdsByTenant.get(tenantId);
  if (!hold) {
    hold = { sockets: new Map(), unsentBytes: 0, queuedBytes: 0 };
    holdsByTenant.set(tenantId, hold);
  }
  return hold;
}

function forgetIfEmpty(tenantId: string, hold: TenantHold): void {
  if (hold.sockets.size === 0 && hold.queuedBytes === 0) holdsByTenant.delete(tenantId);
}

/** The tenant's open sockets, queued and unsent bytes; undefined for a tenant that holds nothing. */
export function heldBy(tenantId: string): { sockets: number; queuedBytes: number; unsentBytes: number } | undefined {
  const hold = holdsByTenant.get(tenantId);
  return hold && { sockets: hold.sockets.size, queuedBytes: hold.queuedBytes, unsentBytes: hold.unsentBytes };
}

/** The limit one more socket of the tenant would pass; null while it has room. */
export function socketLimit(tenantId: string): HeldLimit | null {
  if ((holdsByTenant.get(tenantId)?.sockets.size ?? 0) >= tenantPartOf(relay.maxSockets)) return 'part';
  return openSockets >= relay.maxSockets ? 'whole' : null;
}

/** Counts an open socket for its tenant; returns null once counted, else the limit that refuses it. */
export function takeSocket(tenantId: string, socket: CollabSocket): HeldLimit | null {
  const limit = socketLimit(tenantId);
  if (limit) return limit;
  holdOf(tenantId).sockets.set(socket, { unsentBytes: 0, queuedBytes: 0 });
  openSockets += 1;
  return null;
}

/** Gives back a socket's place and its unsent bytes; a socket the tenant does not hold changes nothing. */
export function releaseSocket(tenantId: string, socket: CollabSocket): void {
  const hold = holdOf(tenantId);
  const socketHold = hold.sockets.get(socket);
  if (socketHold) {
    hold.sockets.delete(socket);
    openSockets -= 1;
    hold.unsentBytes -= socketHold.unsentBytes;
    unsentBytes -= socketHold.unsentBytes;
  }
  forgetIfEmpty(tenantId, hold);
}

const chargedBytes = (frameBytes: number) => frameBytes + relay.queuedFrameOverheadBytes;

/**
 * Charges a frame about to wait in the socket's queue; returns null once charged, else the limit that refuses it.
 * @throws For a socket that holds no place: the upgrade takes every socket's place before its first frame.
 */
export function takeQueuedFrame(tenantId: string, socket: CollabSocket, frameBytes: number): Limit | null {
  const hold = holdsByTenant.get(tenantId);
  const socketHold = hold?.sockets.get(socket);
  if (!hold || !socketHold) throw new Error(`A socket of tenant ${tenantId} that holds no place queued a frame`);
  const bytes = chargedBytes(frameBytes);
  if (socketHold.queuedBytes + bytes > socketLimits.maxQueuedBytes) return 'socket';
  if (hold.queuedBytes + bytes > tenantPartOf(relay.maxQueuedBytes)) return 'part';
  if (queuedBytes + bytes > relay.maxQueuedBytes) return 'whole';
  socketHold.queuedBytes += bytes;
  hold.queuedBytes += bytes;
  queuedBytes += bytes;
  return null;
}

/** Releases what `takeQueuedFrame` charged, once the frame's task ran or was skipped. */
export function releaseQueuedFrame(tenantId: string, socket: CollabSocket, frameBytes: number): void {
  const bytes = chargedBytes(frameBytes);
  const hold = holdOf(tenantId);
  const socketHold = hold.sockets.get(socket);
  if (socketHold) socketHold.queuedBytes -= bytes;
  hold.queuedBytes -= bytes;
  queuedBytes -= bytes;
  forgetIfEmpty(tenantId, hold);
}

/**
 * Charges bytes sent to a socket until they leave the process; returns the send callback that releases them.
 * A socket no tenant holds is charged nothing: the upgrade takes every socket's place, so only a unit test's socket has none.
 */
export function chargeUnsent(tenantId: string, socket: CollabSocket, bytes: number): () => void {
  const hold = holdsByTenant.get(tenantId);
  const socketHold = hold?.sockets.get(socket);
  if (!hold || !socketHold) return () => undefined;
  socketHold.unsentBytes += bytes;
  hold.unsentBytes += bytes;
  unsentBytes += bytes;
  return () => {
    // A socket released at its close or its end gave back what it held.
    if (hold.sockets.get(socket) !== socketHold) return;
    socketHold.unsentBytes -= bytes;
    hold.unsentBytes -= bytes;
    unsentBytes -= bytes;
  };
}

/** A socket to end for unsent bytes, the limit its tenant passes, and what it holds. */
interface UnsentHolder {
  tenantId: string;
  socket: CollabSocket;
  limit: HeldLimit;
  unsentBytes: number;
}

function largestHolder(tenantId: string, hold: TenantHold, limit: HeldLimit): UnsentHolder | null {
  let largest: UnsentHolder | null = null;
  for (const [socket, socketHold] of hold.sockets) {
    if (socketHold.unsentBytes > (largest?.unsentBytes ?? 0)) largest = { tenantId, socket, limit, unsentBytes: socketHold.unsentBytes };
  }
  return largest;
}

/**
 * The socket to end before a frame of `frameBytes` to the tenant fits; null once it fits, or when no socket holds anything to give back.
 * Past the tenant's part, its own largest holder; past the relay's whole, the largest holder of the tenant that holds most.
 */
export function unsentHolderToEnd(tenantId: string, frameBytes: number): UnsentHolder | null {
  const hold = holdsByTenant.get(tenantId);
  if (hold && hold.unsentBytes + frameBytes > tenantPartOf(relay.maxUnsentBytes)) {
    const holder = largestHolder(tenantId, hold, 'part');
    if (holder) return holder;
  }
  if (unsentBytes + frameBytes <= relay.maxUnsentBytes) return null;
  let top: [string, TenantHold] | null = null;
  for (const entry of holdsByTenant) if (entry[1].unsentBytes > (top?.[1].unsentBytes ?? 0)) top = entry;
  return top && largestHolder(top[0], top[1], 'whole');
}
