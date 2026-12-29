// review:unreviewed

import type { RequestContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { checkRateLimitStatus, keyPartOf } from '#/middlewares/rate-limiter/buckets';
import { emailEnumLimiter } from '#/middlewares/rate-limiter/limiters';
import { listSignInFederations } from '#/modules/auth/core/federations/list-sign-in-federations';
import { getIp } from '#/utils/get-ip';

/** What the sign-in page offers this address: restricted mode while its email checks are limited, the federations and whether email works. */
export async function getSignInOfferOp(ctx: RequestContext) {
  const limitStatus = checkRateLimitStatus(emailEnumLimiter, keyPartOf('ip', getIp(ctx) ?? ''));
  const [{ isLimited, retryAfter }, federations] = await Promise.all([limitStatus, listSignInFederations()]);

  return { restrictedMode: isLimited, ...(retryAfter && { retryAfter }), federations, emailEnabled: mailer.enabled };
}
