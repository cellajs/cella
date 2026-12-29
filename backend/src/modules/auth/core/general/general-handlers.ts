// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { checkEmailOp } from '#/modules/auth/core/devices/operations/check-email';
import { authGeneralRoutes } from '#/modules/auth/core/general/general-routes';
import { getSignInOfferOp } from '#/modules/auth/core/general/operations/get-sign-in-offer';
import { acceptInvitationTokenOp } from '#/modules/auth/core/invitations/operations/accept-invitation-token';
import { confirmInvitationAddressOp } from '#/modules/auth/core/invitations/operations/confirm-invitation-address';
import { resendInvitationWithTokenOp } from '#/modules/auth/core/invitations/operations/resend-invitation-with-token';
import { signOutOp } from '#/modules/auth/core/sessions/operations/sign-out';
import { getMfaChallengeOp } from '#/modules/auth/core/tokens/operations/get-mfa-challenge';
import { getRedeemedLinkOp } from '#/modules/auth/core/tokens/operations/get-redeemed-link';
import { openLinkTokenOp, redeemLinkTokenOp } from '#/modules/auth/core/tokens/operations/open-link-token';
import { requireCookieToken, spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';

const app = new OpenAPIHono<Env>();

app.openapi(authGeneralRoutes.getSignInOffer, async (ctx) => ctx.json(await getSignInOfferOp(ctx), 200));

app.openapi(authGeneralRoutes.checkEmail, async (ctx) => ctx.json(await checkEmailOp(ctx, ctx.req.valid('json').email), 200));

app.openapi(authGeneralRoutes.getMfaChallenge, async (ctx) => ctx.json(await getMfaChallengeOp(ctx), 200, { 'Cache-Control': 'no-store' }));

app.openapi(authGeneralRoutes.openLinkToken, (ctx) => {
  // Prevent leaking the path token via the Referer header.
  ctx.header('Referrer-Policy', 'no-referrer');
  const { token, kind } = ctx.req.valid('param');
  return openLinkTokenOp(ctx, kind, token);
});

app.openapi(authGeneralRoutes.redeemLinkToken, async (ctx) => {
  const redirectUrl = await redeemLinkTokenOp(ctx, ctx.req.valid('param').kind);
  return ctx.json({ redirectUrl }, 200);
});

app.openapi(authGeneralRoutes.getRedeemedLink, async (ctx) =>
  ctx.json(await getRedeemedLinkOp(ctx, ctx.req.valid('param')), 200, { 'Cache-Control': 'no-store' }),
);

app.openapi(authGeneralRoutes.acceptInvitationToken, async (ctx) => {
  const token = await requireCookieToken(ctx, 'invitation');

  // Clear the browser's invitation cookie after acceptance deletes the DB tokens.
  const entity = await acceptInvitationTokenOp(ctx, token);
  await spendCookieToken(ctx, 'invitation');

  return ctx.json(entity, 200);
});

app.openapi(authGeneralRoutes.confirmInvitationAddress, async (ctx) => {
  const token = await requireCookieToken(ctx, 'invitation');

  await confirmInvitationAddressOp(ctx, token);

  return ctx.body(null, 204);
});

app.openapi(authGeneralRoutes.resendInvitationWithToken, async (ctx) => {
  const { tokenId } = ctx.req.valid('json');

  // Always return 204 to avoid disclosing whether an invitation id exists.
  await resendInvitationWithTokenOp(ctx, tokenId);

  return ctx.body(null, 204);
});

app.openapi(authGeneralRoutes.signOut, async (ctx) => {
  await signOutOp(ctx);
  return ctx.body(null, 204);
});

export const authGeneralHandlers = app;
