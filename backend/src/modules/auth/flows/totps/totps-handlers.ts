import { getRandomValues } from 'node:crypto';
import { OpenAPIHono } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { deleteAuthCookie, getAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { stampStepUp } from '#/modules/auth/core/step-up/operations/stamp-step-up';
import { mfaFactorRules } from '#/modules/auth/flows/mfa/operations/factor-rules';
import { completeMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import { createTOTPKeyURI } from '#/modules/auth/flows/totps/helpers/totp-core';
import { verifyTotp } from '#/modules/auth/flows/totps/operations/verify-totp';
import { deleteTotp, findTotp, insertTotp } from '#/modules/auth/flows/totps/totps-queries';
import { authTotpsRoutes } from '#/modules/auth/flows/totps/totps-routes';
import { encodeBase32 } from '#/utils/base32';
import { TimeSpan } from '#/utils/time-span';

/** How long a TOTP setup waits for its first code: the pending secret's cookie lives that long. */
const totpSetupLifetime = new TimeSpan(5, 'm');

const app = new OpenAPIHono<Env>();

app.openapi(authTotpsRoutes.generateTotpKey, async (ctx) => {
  const user = ctx.var.user;

  if (await findTotp(ctx, { userId: user.id })) throw new AppError(409, 'resource_already_exists', 'warn');

  // 160 bits, the shared secret length RFC 4226 recommends.
  const secretBytes = getRandomValues(new Uint8Array(20));

  const manualKey = encodeBase32(secretBytes);

  setAuthCookie(ctx, 'totp-challenge', manualKey, totpSetupLifetime);

  const totpUri = createTOTPKeyURI(appConfig.slug, user.email, secretBytes, appConfig.totp.intervalInSeconds, appConfig.totp.digits);

  return ctx.json({ totpUri, manualKey }, 200);
});

app.openapi(authTotpsRoutes.createTotp, async (ctx) => {
  const user = ctx.var.user;

  const { code } = ctx.req.valid('json');

  if (await findTotp(ctx, { userId: user.id })) throw new AppError(409, 'resource_already_exists', 'warn');

  const pendingSecret = getAuthCookie(ctx, 'totp-challenge');
  if (!pendingSecret) throw new AppError(400, 'invalid_credentials', 'warn');

  // The confirming code's step is stored with the secret, so the same code cannot also answer a second factor.
  const lastUsedStep = await verifyTotp({ user, code, pendingSecret });
  const inserted = await insertTotp(ctx, { userId: user.id, secret: pendingSecret, lastUsedStep });
  if (!inserted) throw new AppError(409, 'resource_already_exists', 'warn');

  // Clean up the challenge cookie to prevent reuse
  deleteAuthCookie(ctx, 'totp-challenge');

  // The confirming code proved the new authenticator on this session, which steps the session up with it.
  await stampStepUp(ctx, 'totp');
  sendAccountSecurityEmail(user, 'totp-added');
  await recordSecurityEvent('auth.factor_added', { outcome: 'success', subject: { entityType: 'user', id: user.id }, details: { factor: 'totp' } });

  return ctx.body(null, 201);
});

app.openapi(authTotpsRoutes.deleteTotp, async (ctx) => {
  const user = ctx.var.user;

  // The delete rolls back when MFA is on: it keeps the authenticator app until MFA is turned off.
  const deleted = await mfaFactorRules.removeFactor(user.id, (txCtx) => deleteTotp(txCtx, { userId: user.id }));

  // Without an authenticator app the answer is 204 as well, but only a deletion mails the user.
  if (deleted) {
    sendAccountSecurityEmail(user, 'totp-deleted');
    await recordSecurityEvent('auth.factor_removed', {
      outcome: 'success',
      subject: { entityType: 'user', id: user.id },
      details: { factor: 'totp' },
    });
  }

  return ctx.body(null, 204);
});

app.openapi(authTotpsRoutes.signInWithTotp, async (ctx) => {
  await completeMfaChallenge(ctx, { strategy: 'totp', code: ctx.req.valid('json').code });

  return ctx.body(null, 204);
});

export const authTotpsHandlers = app;
