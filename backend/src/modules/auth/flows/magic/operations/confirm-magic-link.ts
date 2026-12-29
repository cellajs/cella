// review:unreviewed

import type { RequestContext } from '#/core/context';
import { deleteAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { findFollowedInvitation } from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { redeemToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { requirePendingMagicLink } from '#/modules/auth/flows/magic/operations/magic-link-browser';
import { resolveMagicLinkAccount } from '#/modules/auth/flows/magic/operations/magic-sign-up';
import { signInWithMagicLink } from '#/modules/auth/flows/magic/operations/sign-in-with-magic-link';

/**
 * Signs this browser in with the magic link it holds, on the POST from the confirmation page.
 * @returns The redirect a completed sign-in gives.
 * @throws What `requirePendingMagicLink` and `redeemToken` throw.
 */
export async function confirmMagicLinkOp(ctx: RequestContext) {
  const rawToken = requirePendingMagicLink(ctx);

  const followed = await findFollowedInvitation(ctx);
  // Redeemed like opening the link in its own browser, including rejection while signed in as someone else.
  const token = await redeemToken(ctx, { kind: 'magic', rawToken, resolveAccount: resolveMagicLinkAccount });
  deleteAuthCookie(ctx, 'magic-held');

  return signInWithMagicLink(ctx, token, followed);
}
