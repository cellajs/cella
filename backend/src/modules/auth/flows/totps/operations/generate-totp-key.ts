// review:unreviewed

import { getRandomValues } from 'node:crypto';
import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { RequestContext, UserContext } from '#/core/context';
import { setAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { createTotpKeyUri } from '#/modules/auth/flows/totps/helpers/totp-core';
import { findTotp } from '#/modules/auth/flows/totps/totps-queries';
import { encodeBase32 } from '#/utils/base32';
import { TimeSpan } from '#/utils/time-span';

const totpSetupLifetime = new TimeSpan(5, 'm');

/**
 * Generates a TOTP secret and holds it in this browser's `totp-setup` cookie until a code confirms it.
 * @returns The secret as an `otpauth://` URI and as the key a user types.
 * @throws AppError 409 `resource_already_exists` for a user with an authenticator app.
 */
export async function generateTotpKeyOp(ctx: RequestContext & UserContext) {
  const { user } = ctx.var;

  if (await findTotp(ctx, { userId: user.id })) throw new AppError(409, 'resource_already_exists', 'warn');

  // 160 bits, the shared secret length RFC 4226 recommends.
  const secretBytes = getRandomValues(new Uint8Array(20));
  const manualKey = encodeBase32(secretBytes);
  setAuthCookie(ctx, 'totp-setup', manualKey, totpSetupLifetime);

  const totpUri = createTotpKeyUri(appConfig.slug, user.email, secretBytes, appConfig.totp.intervalInSeconds, appConfig.totp.digits);
  return { totpUri, manualKey };
}
