// review status:unreviewed

import type { ActorId } from '#/db/utils/ids';
import { getIsoDate } from '#/utils/iso-date';

/**
 * The one way to set `updatedAt` and `updatedBy` on an `auditColumns` row: every write spreads these stamps.
 * @param actorId - Null for a server-driven write; its brand lets a user-only table refuse a service account.
 * @param at - The moment, when the write already holds it.
 */
export const updateStamps = <A extends ActorId | null>(actorId: A, at: string = getIsoDate()) => ({ updatedAt: at, updatedBy: actorId });

/** The tombstone of a product row with `tombstoneColumns`, which is also the row's last write. */
export const deleteStamps = <A extends ActorId>(actorId: A, at: string = getIsoDate()) => ({
  deletedAt: at,
  deletedBy: actorId,
  ...updateStamps(actorId, at),
});
