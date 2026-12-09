import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { readJsonCookie } from '#/modules/auth/core/general/helpers/read-json-cookie';
import { type OAuthCookiePayload, oauthCookiePayloadSchema } from '#/modules/auth/flows/oauth/oauth-schema';
import { safeEqual } from '#/utils/safe-equal';

/**
 * The state cookie a callback resumes, deleted once its state matches: a state serves one round trip.
 * Call it before judging the provider's answer: from this read on, a connect's refusals go back to the account page.
 * @returns null when the cookie is missing, unreadable or holds another round trip's state.
 */
export const readOAuthCookie = (ctx: Context<Env>, state: string): OAuthCookiePayload | null => {
  if (!state) return null;

  const payload = readJsonCookie(ctx, 'oauth-state', oauthCookiePayloadSchema);
  if (!payload || !safeEqual(payload.state, state)) return null;

  deleteAuthCookie(ctx, 'oauth-state');
  if (payload.kind === 'connect') ctx.set('errorPagePath', '/account');
  return payload;
};
