// review:unreviewed

import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { requireSystemAdminAddress, setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { issueCookieToken, readCookieToken, spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { verifyPasskeyAssertion } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import type { WebAuthnAssertion } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { verifyTotp } from '#/modules/auth/flows/totps/operations/verify-totp';
import type { UserModel } from '#/modules/user/user-db';
import { findUserById } from '#/modules/user/user-queries';

/** Starts an MFA challenge and returns the `/auth/mfa` path, or null when MFA is off. */
export const startMfaChallenge = async (ctx: RequestContext, user: UserModel, authMethod: AuthMethod, connectionId: string | null = null) => {
  if (!user.mfaRequired) return null;

  await issueCookieToken(ctx, { kind: 'mfa-challenge', userId: user.id, email: user.email, createdBy: user.id, authMethod, connectionId });

  return '/auth/mfa';
};

/**
 * Reads this browser's MFA challenge without spending it, with its user and the method its sign-in started with.
 * @throws AppError 401 `mfa-challenge_not_found` or `mfa-challenge_expired` without an active challenge.
 * @throws AppError 400 `invalid_request` for a challenge no sign-in issued.
 * @throws AppError 404 `not_found` when the challenge's user is gone.
 */
export const readMfaChallenge = async (ctx: RequestContext): Promise<{ user: UserModel; token: TokenModel; authMethod: AuthMethod }> => {
  const token = await readCookieToken(ctx, 'mfa-challenge');

  // `startMfaChallenge` records both: a challenge without them comes from no sign-in.
  const { userId, authMethod } = token;
  if (!userId || !authMethod) throw new AppError(400, 'invalid_request', 'error');

  const user = await findUserById({ var: { db: baseDb } }, { id: userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });

  return { user, token, authMethod };
};

/** A second factor offered for an MFA challenge. */
export type MfaProof = { factor: 'totp'; code: string } | { factor: 'passkey'; assertion: WebAuthnAssertion };

/**
 * Signs the challenge's account in once the offered factor verifies; a factor that fails leaves the challenge open.
 * @throws AppError 401 `mfa-challenge_not_found` or `mfa-challenge_expired` without an active challenge.
 * @throws AppError 403 `system_access_forbidden` before the factor is checked, for a system admin outside the IP allow-list.
 * @throws what the factor's verification throws (`verifyTotp`, `verifyPasskeyAssertion`).
 */
export const completeMfaChallenge = async (ctx: RequestContext, proof: MfaProof) => {
  const { user, token, authMethod } = await readMfaChallenge(ctx);
  // This request's address may differ from the one that got the challenge.
  await requireSystemAdminAddress(ctx, user);

  if (proof.factor === 'totp') await verifyTotp({ user, code: proof.code });
  else await verifyPasskeyAssertion(ctx, { assertion: proof.assertion, purpose: 'mfa', userId: user.id });

  // The challenge is spent only after the factor verifies: of two concurrent completions, exactly one passes.
  if (!(await spendCookieToken(ctx, 'mfa-challenge'))) throw new AppError(401, 'mfa-challenge_not_found', 'warn');
  await setUserSession(ctx, user, authMethod, 'mfa', { steppedUpVia: proof.factor, connectionId: token.connectionId });
};
