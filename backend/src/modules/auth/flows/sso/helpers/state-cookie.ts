// review:unreviewed

import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { readJsonCookie } from '#/modules/auth/core/general/helpers/read-json-cookie';
import { type RoundTrip, roundTripSchema } from '#/modules/auth/flows/sso/sso-schema';
import { safeEqual } from '#/utils/safe-equal';

/**
 * The state cookie a callback resumes, deleted once its state matches: a state serves one round trip.
 * Call it before judging the federation's answer: from this read on, the refusals of an identity add go back to the account page.
 * @returns null when the cookie is missing, unreadable or holds another round trip's state.
 */
export const readStateCookie = (ctx: Context<Env>, state: string): RoundTrip | null => {
  if (!state) return null;

  const roundTrip = readJsonCookie(ctx, 'sso-state', roundTripSchema);
  if (!roundTrip || !safeEqual(roundTrip.state, state)) return null;

  deleteAuthCookie(ctx, 'sso-state');
  if (roundTrip.kind === 'add-identity') ctx.set('errorPagePath', '/account');
  return roundTrip;
};
