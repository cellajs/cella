// review:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { getAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { heldLinkLifetime, isMagicLinkRequestedHere, requireRedeemable } from '#/modules/auth/core/tokens/token-lifecycle';
import { findLinkToken } from '#/modules/auth/core/tokens/tokens-queries';

const dbCtx = { var: { db: baseDb } };

const confirmSignInPath = '/auth/confirm-sign-in';

/**
 * Returns the unredeemed, unexpired magic link identified by a raw token.
 * @throws AppError 401 `magic_not_found` without a link, else what `requireRedeemable` throws.
 */
export const requireOpenableMagicLink = async (rawToken: string) => {
  const token = await findLinkToken(dbCtx, { kind: 'magic', rawToken });
  if (!token) throw new AppError(401, 'magic_not_found', 'warn');
  requireRedeemable('magic', token);
  return token;
};

/**
 * The raw value of the magic link this browser holds for confirmation.
 * @throws AppError 401 `magic_expired` when it holds none.
 */
export const requirePendingMagicLink = (ctx: RequestContext) => {
  const rawToken = getAuthCookie(ctx, 'magic-held');
  if (!rawToken) throw new AppError(401, 'magic_expired', 'warn');
  return rawToken;
};

/**
 * Holds a link opened outside its browser: a planted or email-scanned link signs nobody in and is not used up.
 * @returns The redirect to the confirmation page, or null to open the link directly.
 */
export const holdMagicLinkOutsideItsBrowser = async (ctx: RequestContext, rawToken: string) => {
  const token = await findLinkToken(dbCtx, { kind: 'magic', rawToken });
  // The direct path rejects an unknown link, and a redeemed one in any browser without that link's single-use cookie.
  if (!token || token.redeemedAt) return null;
  if (isMagicLinkRequestedHere(ctx, token.id)) return null;

  requireRedeemable('magic', token);
  setAuthCookie(ctx, 'magic-held', rawToken, heldLinkLifetime);
  return ctx.redirect(new URL(confirmSignInPath, appConfig.frontendUrl), 302);
};
