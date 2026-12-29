// review:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { settleTotpAttempt, type TotpUser, takeTotpAttempt } from '#/modules/auth/flows/totps/helpers/totp-budget';
import { matchTotpStep } from '#/modules/auth/flows/totps/helpers/totp-core';
import { decryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { findTotp, updateTotpLastUsedStep } from '#/modules/auth/flows/totps/totps-queries';
import { decodeBase32 } from '#/utils/base32';

const { intervalInSeconds, digits, gracePeriodInSeconds } = appConfig.totp;

const dbCtx = { var: { db: baseDb } };

/**
 * Checks the code that confirms a TOTP setup against its secret, not stored yet; records nothing.
 * @returns The time step the code belongs to, which the setup stores with the secret.
 * @throws AppError 429 `too_many_requests` while the account's budget is spent, 401 `invalid_token` for a wrong code.
 */
export const confirmTotpSetup = ({ user, code, secret }: { user: TotpUser; code: string; secret: string }) =>
  checkTotpCode(user, secret, code, async () => true);

/** Checks a code under the account's attempt budget; `spend` returns whether the code's step was still unused. */
async function checkTotpCode(user: TotpUser, secret: string, code: string, spend: (step: number) => Promise<boolean>) {
  const attempt = await takeTotpAttempt(user.id);
  const step = matchTotpStep(decodeBase32(secret), intervalInSeconds, digits, code, gracePeriodInSeconds);
  const accepted = step !== null && (await spend(step));
  await settleTotpAttempt(attempt, user, accepted);

  if (step === null) throw new AppError(401, 'invalid_token', 'warn');
  if (!accepted) throw new AppError(401, 'totp_code_used', 'warn');
  return step;
}

/**
 * A code verifies within ±`gracePeriodInSeconds` and only for a step after the last used one: each code counts once.
 * @returns The time step the code belongs to.
 * @throws AppError 404 `not_found` without a stored secret.
 * @throws AppError 429 `too_many_requests` while the account's budget is spent.
 * @throws AppError 401 `invalid_token` for a wrong code, 401 `totp_code_used` for a code whose step was used.
 */
export const verifyTotp = async ({ user, code }: { user: TotpUser; code: string }) =>
  checkTotpCode(user, await requireStoredSecret(user.id), code, async (step) => !!(await updateTotpLastUsedStep(dbCtx, { userId: user.id, step })));

async function requireStoredSecret(userId: string) {
  const totp = await findTotp(dbCtx, { userId });
  if (!totp) throw new AppError(404, 'not_found', 'warn');

  return decryptTotpSecret(totp.secret);
}
