// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { checkRateLimitStatus, keyPartOf } from '#/middlewares/rate-limiter/buckets';
import { emailEnumLimiter } from '#/middlewares/rate-limiter/limiters';
import { isRecognizedBrowser } from '#/modules/auth/core/devices/operations/recognized-browser';
import { listSignInFederations } from '#/modules/auth/core/federations/list-sign-in-federations';
import { authGeneralRoutes } from '#/modules/auth/core/general/general-routes';
import { acceptInvitationTokenOp } from '#/modules/auth/core/invitations/operations/accept-invitation-token';
import { confirmInvitationAddressOp } from '#/modules/auth/core/invitations/operations/confirm-invitation-address';
import { getRedeemedLinkOp } from '#/modules/auth/core/invitations/operations/get-redeemed-link';
import { resendInvitationWithTokenOp } from '#/modules/auth/core/invitations/operations/resend-invitation-with-token';
import { signOutOp } from '#/modules/auth/core/sessions/operations/sign-out';
import '#/modules/auth/core/sessions/session-listeners';
import { confirmHeldLink, openLinkToken } from '#/modules/auth/core/tokens/operations/open-link-token';
import { requireCookieToken, spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { getIp } from '#/utils/get-ip';

const app = new OpenAPIHono<Env>();

app.openapi(authGeneralRoutes.getSignInOffer, async (ctx) => {
  const limitStatus = checkRateLimitStatus(emailEnumLimiter, keyPartOf('ip', getIp(ctx) ?? ''));
  const [{ isLimited, retryAfter }, federations] = await Promise.all([limitStatus, listSignInFederations()]);

  return ctx.json({ restrictedMode: isLimited, ...(retryAfter && { retryAfter }), federations, emailEnabled: mailer.enabled }, 200);
});

app.openapi(authGeneralRoutes.checkEmail, async (ctx) => {
  const { email } = ctx.req.valid('json');

  const recognized = await isRecognizedBrowser(ctx, email);

  return ctx.json({ recognized }, 200);
});

app.openapi(authGeneralRoutes.getMfaChallenge, async (ctx) => {
  const { email } = await requireCookieToken(ctx, 'mfa-challenge');
  return ctx.json({ email }, 200, { 'Cache-Control': 'no-store' });
});

app.openapi(authGeneralRoutes.openLinkToken, (ctx) => {
  // Prevent leaking the path token via the Referer header.
  ctx.header('Referrer-Policy', 'no-referrer');
  const { token, kind } = ctx.req.valid('param');
  return openLinkToken(ctx, kind, token);
});

app.openapi(authGeneralRoutes.redeemLinkToken, async (ctx) => {
  const redirectUrl = await confirmHeldLink(ctx, ctx.req.valid('param').kind);
  return ctx.json({ redirectUrl }, 200);
});

app.openapi(authGeneralRoutes.getRedeemedLink, async (ctx) => {
  const { kind, id: tokenId } = ctx.req.valid('param');

  const token = await requireCookieToken(ctx, kind);
  // Return 401 not_found when the cookie token id differs from the path param.
  if (token.id !== tokenId) throw new AppError(401, `${kind}_not_found`, 'warn');

  return ctx.json(await getRedeemedLinkOp(ctx, token), 200, { 'Cache-Control': 'no-store' });
});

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
