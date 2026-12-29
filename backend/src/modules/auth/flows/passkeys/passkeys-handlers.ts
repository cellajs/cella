// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { deviceColumns, requestDevice } from '#/lib/request-device';
import { recordAct } from '#/modules/activities/record-act';
import { sendAccountSecurityEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { resolveSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { stampStepUp } from '#/modules/auth/core/step-up/operations/stamp-step-up';
import { spendCookieToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { mfaFactorRules } from '#/modules/auth/flows/mfa/operations/factor-rules';
import { completeMfaChallenge, requireMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import {
  issuePasskeyChallenge,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import { deletePasskey, insertPasskey } from '#/modules/auth/flows/passkeys/passkeys-queries';
import { authPasskeysRoutes } from '#/modules/auth/flows/passkeys/passkeys-routes';
import { requireUser } from '#/modules/user/operations/require-user';

const app = new OpenAPIHono<Env>();

app.openapi(authPasskeysRoutes.createPasskey, async (ctx) => {
  const user = ctx.var.user;

  const { attestation, nameOnDevice, userHandle = null } = ctx.req.valid('json');

  const credential = await verifyPasskeyRegistration(ctx, attestation, user.id);

  // A credential id belongs to one account: registering an existing credential id is rejected.
  const newPasskey = await insertPasskey(ctx, {
    values: { userId: user.id, ...credential, userHandle, nameOnDevice, ...deviceColumns(requestDevice(ctx)) },
  });
  if (!newPasskey) throw new AppError(409, 'resource_already_exists', 'warn');

  // The registration proved the new passkey on this session: the step-up lets the waiting action run next.
  await stampStepUp(ctx, 'passkey');
  sendAccountSecurityEmail(user, 'passkey-added', { passkeyName: newPasskey.nameOnDevice });
  await recordAct('auth.factor_added', {
    outcome: 'success',
    subject: { entityType: 'user', id: user.id },
    details: { factor: 'passkey' },
  });

  return ctx.json(newPasskey, 201, { Location: `${appConfig.apiAuthUrl}/passkeys/${newPasskey.id}` });
});

app.openapi(authPasskeysRoutes.deletePasskey, async (ctx) => {
  const user = ctx.var.user;

  const { passkeyId } = ctx.req.valid('param');

  // The delete rolls back when MFA is on and this was the last passkey: it stays until MFA is turned off.
  const deleted = await mfaFactorRules.deleteFactor(user.id, (txCtx) => deletePasskey(txCtx, { userId: user.id, id: passkeyId }));

  // Returns 204 even for a passkey id the user does not hold, without sending an email.
  if (deleted) {
    sendAccountSecurityEmail(user, 'passkey-deleted', { passkeyName: deleted.nameOnDevice });
    await recordAct('auth.factor_removed', {
      outcome: 'success',
      subject: { entityType: 'user', id: user.id },
      details: { factor: 'passkey' },
    });
  }

  return ctx.body(null, 204);
});

app.openapi(authPasskeysRoutes.generatePasskeyChallenge, async (ctx) => {
  const { purpose } = ctx.req.valid('json');

  // A sign-in passkey challenge has no account: the account comes from the passkey the browser picks.
  if (purpose === 'authentication') return ctx.json(await issuePasskeyChallenge(ctx, { purpose }), 200);

  const { user } = purpose === 'mfa' ? await requireMfaChallenge(ctx) : await resolveSession(ctx);
  return ctx.json(await issuePasskeyChallenge(ctx, { purpose, userId: user.id }), 200);
});

app.openapi(authPasskeysRoutes.signInWithPasskey, async (ctx) => {
  const { purpose, assertion } = ctx.req.valid('json');

  if (purpose === 'mfa') {
    await completeMfaChallenge(ctx, { factor: 'passkey', assertion });
    return ctx.body(null, 204);
  }

  const userId = await verifyPasskeyAssertion(ctx, { assertion, purpose: 'authentication' });
  const user = await requireUser(ctx, userId);

  // A passkey sign-in also ends an MFA challenge this browser left open.
  await spendCookieToken(ctx, 'mfa-challenge');

  // The ceremony verifies the user: the sign-in records its passkey as a second-factor proof, as an MFA completion does.
  await setUserSession(ctx, user, 'passkey', { steppedUpVia: 'passkey' });

  return ctx.body(null, 204);
});

export const authPasskeysHandlers = app;
