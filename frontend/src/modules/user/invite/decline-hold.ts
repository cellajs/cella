// review status:unreviewed

import { appConfig } from 'shared';

const holdMs = appConfig.retention.declinedInvitationHoldDays * 24 * 60 * 60 * 1000;

/**
 * The nightly sweep removes the declined invitation within a day after this moment, which frees the address.
 * @returns Epoch milliseconds.
 */
export const declineHoldEnd = (declinedAt: string) => Date.parse(declinedAt) + holdMs;
