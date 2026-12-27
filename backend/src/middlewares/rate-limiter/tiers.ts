// review:unreviewed

import type { ErrorKey } from '#/core/app-error';
import {
  type AttemptReservation,
  blockSpentBucket,
  getRateLimiterInstance,
  refundAttempt,
  rejectRateLimited,
  reserveAttempt,
} from '#/middlewares/rate-limiter/buckets';
import type { BucketLimits, LimiterStore, Outcome, Tier } from '#/middlewares/rate-limiter/types';
import { log } from '#/utils/logger';

/** A zero block duration would block forever in the store; fall back to the counting window. */
export const blockSecondsOf = ({ duration, blockDuration }: BucketLimits) => (blockDuration > 0 ? blockDuration : duration);

const slowLimits: BucketLimits = { points: 100, duration: 60 * 60 * 24, blockDuration: 60 * 60 * 3 };

/** The 24-hour bucket behind a failure budget: a success gives its attempt back but resets nothing. */
export const slowTier = (keyPrefix: string): Tier => ({
  store: getRateLimiterInstance({ ...slowLimits, keyPrefix: `${keyPrefix}:slow` }),
  limits: slowLimits,
  counts: 'fail',
  resetsOnSuccess: false,
});

/** Reserved attempt across tiers; `held` lists only tiers that counted it, with store and count. */
export interface Reservation {
  key: string;
  held: { tier: Tier; store: LimiterStore; count: number }[];
}

/**
 * Counts an attempt in every tier before guarded work runs (parallel bursts pass at most `points` attempts).
 * Rejections neither count nor block in any tier; store failures leave the attempt uncounted in that tier.
 * @returns Reservation to settle with `settleTiers` once the outcome is known.
 * @throws AppError 429 `too_many_requests` (or `rejectionType`) while a tier is spent, with `rejectionReason`.
 */
export const reserveTiers = async (tiers: Tier[], key: string, rejectionType?: ErrorKey, rejectionReason?: string): Promise<Reservation> => {
  const reservation: Reservation = { key, held: [] };
  for (const tier of tiers) {
    let taken: AttemptReservation;
    try {
      taken = await reserveAttempt(tier.store, key, tier.limits);
    } catch (err) {
      log.warn('Rate limit attempt not counted', { key, err });
      continue;
    }
    if (!taken.allowed) {
      await settleTiers(reservation, 'other');
      return rejectRateLimited(taken.state, rejectionType, rejectionReason);
    }
    reservation.held.push({ tier, store: taken.store, count: taken.state.consumedPoints });
  }
  return reservation;
};

/**
 * Settles a reserved attempt once its outcome is known: nothing but a counted failure ever blocks a limiter key.
 * @returns The tiers this failure locked out by taking their last attempt, once per lockout.
 */
export const settleTiers = async ({ key, held }: Reservation, outcome: Outcome): Promise<Tier[]> => {
  const lockedOut: Tier[] = [];
  for (const { tier, store, count } of held) {
    try {
      if (outcome === tier.counts) {
        if (tier.counts !== 'fail') continue;
        const blocked = await blockSpentBucket(store, key, tier.limits.points, blockSecondsOf(tier.limits));
        if (blocked && count >= tier.limits.points) lockedOut.push(tier);
      } else if (outcome === 'success' && tier.resetsOnSuccess) {
        await store.delete(key);
      } else {
        await refundAttempt(store, key);
      }
    } catch (err) {
      log.warn('Rate limit attempt could not be settled', { key, err });
    }
  }
  return lockedOut;
};
