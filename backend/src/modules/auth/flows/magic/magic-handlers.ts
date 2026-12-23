// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { requireSwitchOn } from '#/middlewares/config-switch';
import { deleteAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { findFollowedInvitation } from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { registerLinkOpener } from '#/modules/auth/core/tokens/operations/open-link-token';
import { forgetMagicLinkRequest, redeemToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { authMagicLinkRoutes } from '#/modules/auth/flows/magic/magic-routes';
import {
  holdMagicLinkOutsideItsBrowser,
  requireOpenableMagicLink,
  requirePendingMagicLink,
} from '#/modules/auth/flows/magic/operations/magic-link-browser';
import { resolveMagicLinkAccount } from '#/modules/auth/flows/magic/operations/magic-sign-up';
import { sendMagicLinkOp } from '#/modules/auth/flows/magic/operations/send-magic-link';
import { signInWithMagicLink } from '#/modules/auth/flows/magic/operations/sign-in-with-magic-link';

// Of the link kinds, only `magic` belongs to a sign-in method: its handler checks the method's switch.
registerLinkOpener('magic', async (ctx, rawToken) => {
  requireSwitchOn({ authMethod: 'magic' });
  const held = await holdMagicLinkOutsideItsBrowser(ctx, rawToken);
  if (held) return held;

  const followed = await findFollowedInvitation(ctx);
  // A sign-up link creates its account at this click, which proves the inbox.
  const token = await redeemToken(ctx, { kind: 'magic', rawToken, resolveAccount: resolveMagicLinkAccount });
  forgetMagicLinkRequest(ctx);
  return signInWithMagicLink(ctx, token, followed);
});

const app = new OpenAPIHono<Env>();

app.openapi(authMagicLinkRoutes.sendMagicLink, async (ctx) => {
  const { email, redirectPath } = ctx.req.valid('json');
  await sendMagicLinkOp(ctx, { email, redirectPath });
  return ctx.body(null, 204);
});

app.openapi(authMagicLinkRoutes.getPendingMagicLink, async (ctx) => {
  const token = await requireOpenableMagicLink(requirePendingMagicLink(ctx));
  // The full address: a masked one looks alike for two accounts on one domain, and a planted link would pass unnoticed.
  return ctx.json({ email: token.email }, 200, { 'Cache-Control': 'no-store' });
});

app.openapi(authMagicLinkRoutes.confirmMagicLink, async (ctx) => {
  const rawToken = requirePendingMagicLink(ctx);

  const followed = await findFollowedInvitation(ctx);
  // Redeemed like opening the link in its own browser, including rejection while signed in as someone else.
  const token = await redeemToken(ctx, { kind: 'magic', rawToken, resolveAccount: resolveMagicLinkAccount });
  deleteAuthCookie(ctx, 'magic-held');

  return signInWithMagicLink(ctx, token, followed);
});

export const authMagicLinkHandlers = app;
