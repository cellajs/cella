// review:unreviewed

import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { deleteAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { readJsonCookie } from '#/modules/auth/core/helpers/read-json-cookie';
import { type SsoRoundTrip, ssoRoundTripSchema } from '#/modules/auth/flows/sso/sso-schema';
import { safeEqual } from '#/utils/safe-equal';

/**
 * Reads and deletes the matching state cookie: each state serves one round trip.
 * Call before handling the federation's response: rejections during add-identity redirect to `/account`.
 * @returns null when the cookie is missing, unreadable, or holds another round trip's state.
 */
export function takeStateCookie(ctx: Context<Env>, state: string): SsoRoundTrip | null {
  if (!state) return null;

  const roundTrip = readJsonCookie(ctx, 'sso-state', ssoRoundTripSchema);
  if (!roundTrip || !safeEqual(roundTrip.state, state)) return null;

  deleteAuthCookie(ctx, 'sso-state');
  if (roundTrip.kind === 'add-identity') ctx.set('errorPagePath', '/account');
  return roundTrip;
}
