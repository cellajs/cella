// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { RequestContext } from '#/core/context';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { completeMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import { verifyPasskeyAssertion } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import type { signInWithPasskeyBodySchema } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { requireUser } from '#/modules/user/operations/require-user';

/**
 * Signs this browser in with a passkey, as a first factor or to complete its MFA challenge.
 * @throws What `verifyPasskeyAssertion`, `completeMfaChallenge` and `setUserSession` throw.
 */
export async function signInWithPasskeyOp(ctx: RequestContext, { purpose, assertion }: z.infer<typeof signInWithPasskeyBodySchema>) {
  if (purpose === 'mfa') return completeMfaChallenge(ctx, { factor: 'passkey', assertion });

  const userId = await verifyPasskeyAssertion(ctx, { assertion, purpose: 'authentication' });
  const user = await requireUser(ctx, userId);

  // A passkey sign-in also ends an MFA challenge this browser left open.
  await spendCookieToken(ctx, 'mfa-challenge');

  // The ceremony verifies the user: the sign-in records its passkey as a second-factor proof, as an MFA completion does.
  await setUserSession(ctx, user, 'passkey', { steppedUpVia: 'passkey' });
}
