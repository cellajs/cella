// review:unreviewed

import { AppError } from '#/core/app-error';
import type { RequestContext, UserContext } from '#/core/context';
import { recordAct } from '#/modules/activities/record-act';
import { deleteAuthCookie, getAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { sendAccountSecurityEmail } from '#/modules/auth/core/helpers/send-account-security-email';
import { stampStepUp } from '#/modules/auth/core/step-up/operations/stamp-step-up';
import { confirmTotpSetup } from '#/modules/auth/flows/totps/operations/verify-totp';
import { findTotp, insertTotp } from '#/modules/auth/flows/totps/totps-queries';

/**
 * Stores the secret of this browser's TOTP setup once `code` confirms it, steps the session up and emails the user.
 * @throws AppError 409 `resource_already_exists` for a user with an authenticator app, 400 `invalid_proof` without a
 *   setup, and what `confirmTotpSetup` throws.
 */
export async function createTotpOp(ctx: RequestContext & UserContext, code: string) {
  const { user } = ctx.var;

  if (await findTotp(ctx, { userId: user.id })) throw new AppError(409, 'resource_already_exists', 'warn');

  const pendingSecret = getAuthCookie(ctx, 'totp-setup');
  if (!pendingSecret) throw new AppError(400, 'invalid_proof', 'warn');

  // Store the confirming code's step with the secret: the same code cannot be reused as a second factor.
  const lastUsedStep = await confirmTotpSetup({ user, code, secret: pendingSecret });
  const inserted = await insertTotp(ctx, { userId: user.id, secret: pendingSecret, lastUsedStep });
  if (!inserted) throw new AppError(409, 'resource_already_exists', 'warn');

  deleteAuthCookie(ctx, 'totp-setup');

  // The confirming code is a TOTP proof on this session, which steps the session up.
  await stampStepUp(ctx, 'totp');
  sendAccountSecurityEmail(user, 'totp-added');
  await recordAct('auth.factor_added', { outcome: 'success', subject: { entityType: 'user', id: user.id }, details: { factor: 'totp' } });
}
