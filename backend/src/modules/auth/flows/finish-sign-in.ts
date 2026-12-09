import type { Context } from 'hono';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { navigationRedirect, resolvePostAuthRedirectPath } from '#/modules/auth/core/general/helpers/redirect-path';
import { type SessionExtras, setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { type AuthStrategy, isSecondFactor } from '#/modules/auth/core/strategies';
import { startMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';

/** Ends every browser-navigated sign-in; a second factor already proven in `extras` skips the MFA challenge. */
export const finishSignIn = async (
  ctx: Context<Env>,
  user: UserWithActorTimes,
  strategy: AuthStrategy,
  redirectPath?: string | null,
  extras: SessionExtras = {},
) => {
  const mfaRedirectPath = isSecondFactor(extras.steppedUpVia) ? null : await startMfaChallenge(ctx, user, strategy, extras.connectionId);

  const resolvedPath = resolvePostAuthRedirectPath({ redirectPath, mfaPath: mfaRedirectPath });
  const redirectUrl = new URL(resolvedPath, appConfig.frontendUrl);

  if (!mfaRedirectPath) await setUserSession(ctx, user, strategy, 'regular', extras);

  return navigationRedirect(ctx, redirectUrl);
};
