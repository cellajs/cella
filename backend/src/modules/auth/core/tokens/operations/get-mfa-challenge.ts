// review:unreviewed

import type { RequestContext } from '#/core/context';
import { requireCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';

/**
 * The address of the account whose MFA challenge this browser holds.
 * @throws AppError 401 `mfa-challenge_not_found` or `mfa-challenge_expired`.
 */
export async function getMfaChallengeOp(ctx: RequestContext) {
  const { email } = await requireCookieToken(ctx, 'mfa-challenge');
  return { email };
}
