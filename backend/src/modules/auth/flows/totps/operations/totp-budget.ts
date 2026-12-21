// review:unreviewed

import { getRateLimiterInstance } from '#/middlewares/rate-limiter/buckets';
import { type Reservation, reserveTiers, settleTiers, slowTier } from '#/middlewares/rate-limiter/tiers';
import type { BucketLimits, Tier } from '#/middlewares/rate-limiter/types';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import type { UserModel } from '#/modules/user/user-db';

/** The account whose codes are checked; a lockout emails it. */
export type TotpUser = Pick<UserModel, 'id' | 'email' | 'name' | 'languageCode'>;

const hourly: BucketLimits = { points: 5, duration: 60 * 60, blockDuration: 60 * 30 };

// Three weeks: a memory store drops a key by setTimeout, which fires at once for a delay over 24.8 days.
const threeWeeksSeconds = 60 * 60 * 24 * 21;
const long: BucketLimits = { points: 100, duration: threeWeeksSeconds, blockDuration: threeWeeksSeconds };

/** A guesser who waits out every block, from any IP or route, still tries at most 100 codes in three weeks. */
const tiers: Tier[] = [
  {
    store: getRateLimiterInstance({ ...hourly, keyPrefix: 'totpAccount' }),
    limits: hourly,
    counts: 'fail',
    resetsOnSuccess: true,
  },
  slowTier('totpAccount'),
  {
    store: getRateLimiterInstance({ ...long, keyPrefix: 'totpAccount:long' }),
    limits: long,
    counts: 'fail',
    resetsOnSuccess: false,
  },
];

/**
 * Counts a TOTP attempt before its code is checked: a parallel burst checks no more codes than the budget holds.
 * @throws AppError 429 `too_many_requests` while a tier is spent, even for the right code.
 */
export const takeTotpAttempt = (userId: string) => reserveTiers(tiers, `userId:${userId}`);

/** Settles an attempt after its code is checked; a lockout emails the user once with the longest block duration. */
export const settleTotpAttempt = async (attempt: Reservation, user: TotpUser, verified: boolean) => {
  const lockedOut = await settleTiers(attempt, verified ? 'success' : 'fail');
  const [longest] = lockedOut.map(({ limits }) => limits).sort((a, b) => b.blockDuration - a.blockDuration);
  if (longest) sendAccountSecurityEmail(user, 'totp-lockout', { attempts: longest.points, duration: longest.blockDuration });
};
