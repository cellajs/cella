// review:unreviewed

import type { RequestContext } from '#/core/context';
import { requireOpenableMagicLink, requirePendingMagicLink } from '#/modules/auth/flows/magic/operations/magic-link-browser';

/**
 * The address of the magic link this browser holds for confirmation.
 * @throws What `requirePendingMagicLink` and `requireOpenableMagicLink` throw.
 */
export async function getPendingMagicLinkOp(ctx: RequestContext) {
  const token = await requireOpenableMagicLink(requirePendingMagicLink(ctx));
  // The full address: a masked one looks alike for two accounts on one domain, and a planted link would pass unnoticed.
  return { email: token.email };
}
