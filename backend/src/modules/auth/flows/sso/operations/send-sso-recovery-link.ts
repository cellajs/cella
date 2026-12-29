// review:unreviewed

import { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { requireSwitchOn } from '#/middlewares/config-switch';
import { deleteAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { readJsonCookie } from '#/modules/auth/core/general/helpers/read-json-cookie';
import { sendMagicLinkOp } from '#/modules/auth/flows/magic/operations/send-magic-link';
import { TimeSpan } from '#/utils/time-span';

/** How long the offer stands: the time to read the error page and press the button. */
const recoveryWindow = new TimeSpan(10, 'm');

/** `email` is the address the institution asserted: `proven` when an account holds it, else the institution does not prove it. */
const ssoCollisionSchema = z.object({ email: z.email(), connectionId: z.uuid(), proven: z.boolean() });

/**
 * Remembers the collision in this browser only, for the error page to offer a sign-in link to the address.
 * The address never travels in a URL: only a browser that just signed in at the institution can ask for the link.
 */
export const rememberSsoCollision = (ctx: RequestContext, collision: z.infer<typeof ssoCollisionSchema>) =>
  setAuthCookie(ctx, 'sso-recovery', JSON.stringify(collision), recoveryWindow);

const ssoAddIdentityPath = (connectionId: string) => `/account?addIdentity=${connectionId}#authentication`;

/**
 * Emails a magic link to the remembered collision's address once: another link takes another sign-in at the institution.
 * @throws AppError 400 `invalid_auth_method` while magic links are off, 401 `sso_recovery_expired` without an active offer.
 */
export const sendSsoRecoveryLinkOp = async (ctx: RequestContext) => {
  requireSwitchOn({ authMethod: 'magic' });

  const collision = readJsonCookie(ctx, 'sso-recovery', ssoCollisionSchema);
  if (!collision) throw new AppError(401, 'sso_recovery_expired', 'warn');

  deleteAuthCookie(ctx, 'sso-recovery');

  const { email, connectionId, proven } = collision;
  await sendMagicLinkOp(ctx, { email, redirectPath: ssoAddIdentityPath(connectionId), asserted: { connectionId, proven } });

  return { email };
};
