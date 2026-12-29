// review:unreviewed

import type { RequestContext } from '#/core/context';
import { requireSwitchOn } from '#/middlewares/config-switch';
import { findFollowedInvitation } from '#/modules/auth/core/invitations/operations/accept-followed-invitation';
import { forgetMagicLinkRequest, redeemToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { holdMagicLinkOutsideItsBrowser } from '#/modules/auth/flows/magic/operations/magic-link-browser';
import { resolveMagicLinkAccount } from '#/modules/auth/flows/magic/operations/magic-sign-up';
import { signInWithMagicLink } from '#/modules/auth/flows/magic/operations/sign-in-with-magic-link';

/**
 * Opens an emailed magic link: signs in the browser that requested it, and holds it for confirmation in any other.
 * Of the link kinds, only `magic` belongs to a sign-in method: this checks the method's switch.
 */
export async function openMagicLink(ctx: RequestContext, rawToken: string) {
  requireSwitchOn({ authMethod: 'magic' });
  const held = await holdMagicLinkOutsideItsBrowser(ctx, rawToken);
  if (held) return held;

  const followed = await findFollowedInvitation(ctx);
  // A sign-up link creates its account at this click, which proves the inbox.
  const token = await redeemToken(ctx, { kind: 'magic', rawToken, resolveAccount: resolveMagicLinkAccount });
  forgetMagicLinkRequest(ctx);
  return signInWithMagicLink(ctx, token, followed);
}
