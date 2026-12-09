import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import type { AuthStrategy } from '#/modules/auth/core/strategies';
import { issueCookieToken, readBoundToken, spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import type { TokenRecord } from '#/modules/auth/core/tokens/tokens-queries';
import { verifyPasskeyAssertion } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import type { WebAuthnAssertion } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { verifyTotp } from '#/modules/auth/flows/totps/operations/verify-totp';
import type { UserModel } from '#/modules/user/user-db';
import { findUserById } from '#/modules/user/user-queries';

/** Starts an MFA challenge and returns the `/auth/mfa` path, or null when MFA is off. */
export const initiateMfa = async (ctx: Context<Env>, user: UserModel, strategy: AuthStrategy, connectionId: string | null = null) => {
  if (!user.mfaRequired) return null;

  await issueCookieToken(ctx, { kind: 'confirm-mfa', userId: user.id, email: user.email, createdBy: user.id, authStrategy: strategy, connectionId });

  return '/auth/mfa';
};

/**
 * Reads this browser's MFA challenge without spending it, with its user and the method its sign-in started with.
 * @throws AppError 401 `confirm-mfa_not_found` or `confirm-mfa_expired` without a live challenge.
 * @throws AppError 400 `invalid_request` for a challenge no sign-in issued.
 * @throws AppError 404 `not_found` when the challenge's user is gone.
 */
export const validateConfirmMfaToken = async (ctx: Context<Env>): Promise<{ user: UserModel; token: TokenRecord; authStrategy: AuthStrategy }> => {
  const token = await readBoundToken(ctx, 'confirm-mfa');

  // `initiateMfa` records both: a challenge without them comes from no sign-in.
  const { userId, authStrategy } = token;
  if (!userId || !authStrategy) throw new AppError(400, 'invalid_request', 'error');

  const user = await findUserById({ var: { db: baseDb } }, { id: userId });
  if (!user) throw new AppError(404, 'not_found', 'error', { entityType: 'user' });

  return { user, token, authStrategy };
};

/** A second factor offered for an MFA challenge. */
export type MfaProof = { strategy: 'totp'; code: string } | { strategy: 'passkey'; assertion: WebAuthnAssertion };

/**
 * Signs the challenge's account in once the offered factor verifies; a factor that fails leaves the challenge open.
 * @throws AppError 401 `confirm-mfa_not_found` or `confirm-mfa_expired` without a live challenge.
 * @throws what the factor's verification throws (`verifyTotp`, `verifyPasskeyAssertion`).
 */
export const completeMfaChallenge = async (ctx: Context<Env>, proof: MfaProof) => {
  const { user, token, authStrategy } = await validateConfirmMfaToken(ctx);

  if (proof.strategy === 'totp') await verifyTotp({ user, code: proof.code });
  else await verifyPasskeyAssertion(ctx, { assertion: proof.assertion, purpose: 'mfa', userId: user.id });

  // The challenge is spent only after the factor verifies: of two concurrent completions, exactly one passes.
  if (!(await spendCookieToken(ctx, 'confirm-mfa'))) throw new AppError(401, 'confirm-mfa_not_found', 'warn');
  await setUserSession(ctx, user, authStrategy, 'mfa', { steppedUpVia: proof.strategy, connectionId: token.connectionId });
};
