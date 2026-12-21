// review:unreviewed

import type { ActorId } from '#/db/utils/ids';
import { getIsoDate } from '#/utils/iso-date';

/**
 * Standard `updatedAt`/`updatedBy` fields for `auditColumns` rows; every write spreads these stamps.
 * @param actorId - Null for server-driven writes; branding prevents service accounts in user-only tables.
 * @param at - Explicit timestamp when the caller already computed it.
 */
export const updateStamps = <A extends ActorId | null>(actorId: A, at: string = getIsoDate()) => ({ updatedAt: at, updatedBy: actorId });

/** The tombstone of a product row with `tombstoneColumns`, which is also the row's last write. */
export const deleteStamps = <A extends ActorId>(actorId: A, at: string = getIsoDate()) => ({
  deletedAt: at,
  deletedBy: actorId,
  ...updateStamps(actorId, at),
});
