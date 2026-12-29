// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { RequestContext, UserContext } from '#/core/context';
import { deviceColumns, requestDevice } from '#/lib/request-device';
import { recordAct } from '#/modules/activities/record-act';
import { sendAccountSecurityEmail } from '#/modules/auth/core/helpers/send-account-security-email';
import { stampStepUp } from '#/modules/auth/core/step-up/operations/stamp-step-up';
import { verifyPasskeyRegistration } from '#/modules/auth/flows/passkeys/operations/passkey-challenges';
import { insertPasskey } from '#/modules/auth/flows/passkeys/passkeys-queries';
import type { createPasskeyBodySchema } from '#/modules/auth/flows/passkeys/passkeys-schema';

/**
 * Registers a passkey for the user, steps the session up and emails the user.
 * @throws AppError 409 `resource_already_exists` for a credential id any account registered, and what `verifyPasskeyRegistration` throws.
 */
export async function createPasskeyOp(ctx: RequestContext & UserContext, body: z.infer<typeof createPasskeyBodySchema>) {
  const { user } = ctx.var;
  const { attestation, nameOnDevice, userHandle = null } = body;

  const credential = await verifyPasskeyRegistration(ctx, attestation, user.id);

  // A credential id belongs to one account: registering an existing credential id is rejected.
  const passkey = await insertPasskey(ctx, {
    values: { userId: user.id, ...credential, userHandle, nameOnDevice, ...deviceColumns(requestDevice(ctx)) },
  });
  if (!passkey) throw new AppError(409, 'resource_already_exists', 'warn');

  // The registration proved the new passkey on this session: the step-up lets the waiting action run next.
  await stampStepUp(ctx, 'passkey');
  sendAccountSecurityEmail(user, 'passkey-added', { passkeyName: passkey.nameOnDevice });
  await recordAct('auth.factor_added', {
    outcome: 'success',
    subject: { entityType: 'user', id: user.id },
    details: { factor: 'passkey' },
  });

  return passkey;
}
