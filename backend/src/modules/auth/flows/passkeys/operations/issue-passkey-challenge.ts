// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { RequestContext } from '#/core/context';
import { resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { requireMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import { issuePasskeyChallenge } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import type { issuePasskeyChallengeBodySchema } from '#/modules/auth/flows/passkeys/passkeys-schema';

/**
 * Issues a passkey challenge for a sign-in, for the account of an MFA challenge or for a registration by the signed-in user.
 * @throws AppError 401 without the MFA challenge or the session its purpose needs.
 */
export async function issuePasskeyChallengeOp(ctx: RequestContext, { purpose }: z.infer<typeof issuePasskeyChallengeBodySchema>) {
  // A sign-in passkey challenge has no account: the account comes from the passkey the browser picks.
  if (purpose === 'authentication') return issuePasskeyChallenge(ctx, { purpose });

  const { user } = purpose === 'mfa' ? await requireMfaChallenge(ctx) : await resolveSession(ctx);
  return issuePasskeyChallenge(ctx, { purpose, userId: user.id });
}
