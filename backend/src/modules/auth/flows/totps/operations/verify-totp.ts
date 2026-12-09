import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { matchTOTPStep } from '#/modules/auth/flows/totps/helpers/totp-core';
import { decryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { settleTotpAttempt, type TotpUser, takeTotpAttempt } from '#/modules/auth/flows/totps/operations/totp-budget';
import { findTotp, updateTotpLastUsedStep } from '#/modules/auth/flows/totps/totps-queries';
import { decodeBase32 } from '#/utils/base32';

const { intervalInSeconds, digits, gracePeriodInSeconds } = appConfig.totp;

/** The secret and its last used step go through the base pool, never a route context's `db`. */
const dbCtx = { var: { db: baseDb } };

const findStoredSecret = async (userId: string) => {
  const totp = await findTotp(dbCtx, { userId });
  if (!totp) throw new AppError(404, 'not_found', 'warn');

  return decryptTotpSecret(totp.secret);
};

/** Checks a code under the account's attempt budget; `spend` answers whether the code's step was still unused. */
const checkTotpCode = async (user: TotpUser, secret: string, code: string, spend: (step: number) => Promise<boolean>) => {
  const attempt = await takeTotpAttempt(user.id);
  const step = matchTOTPStep(decodeBase32(secret), intervalInSeconds, digits, code, gracePeriodInSeconds);
  const spent = step !== null && (await spend(step));
  await settleTotpAttempt(attempt, user, spent);

  if (step === null) throw new AppError(401, 'invalid_token', 'warn');
  if (!spent) throw new AppError(401, 'totp_code_used', 'warn');
  return step;
};

/**
 * Checks the code that confirms a TOTP setup against its secret, not stored yet; records nothing.
 * @returns The time step the code belongs to, which the setup stores with the secret.
 * @throws AppError 429 `too_many_requests` while the account's budget is spent, 401 `invalid_token` for a wrong code.
 */
export const confirmTotpSetup = ({ user, code, secret }: { user: TotpUser; code: string; secret: string }) =>
  checkTotpCode(user, secret, code, async () => true);

/**
 * A code verifies within ±`gracePeriodInSeconds` and only for a step after the last used one: each code counts once.
 * @returns The time step the code belongs to.
 * @throws AppError 404 `not_found` without a stored secret.
 * @throws AppError 429 `too_many_requests` while the account's budget is spent.
 * @throws AppError 401 `invalid_token` for a wrong code, 401 `totp_code_used` for a code whose step was used.
 */
export const verifyTotp = async ({ user, code }: { user: TotpUser; code: string }) =>
  checkTotpCode(user, await findStoredSecret(user.id), code, async (step) => !!(await updateTotpLastUsedStep(dbCtx, { userId: user.id, step })));
