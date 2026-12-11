// review status:unreviewed

import { appConfig } from 'shared';
import type { RequestContext } from '#/core/context';
import { type AuthMethod, isSecondFactor } from '#/modules/auth/core/auth-methods';
import { navigationRedirect, resolvePostAuthRedirectPath } from '#/modules/auth/core/general/helpers/redirect-path';
import { type SessionExtras, setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { startMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';

/** Ends every browser-navigated sign-in; a second factor already proven in `extras` skips the MFA challenge. */
export const finishSignIn = async (
  ctx: RequestContext,
  user: UserWithActorTimes,
  authMethod: AuthMethod,
  redirectPath?: string | null,
  extras: SessionExtras = {},
) => {
  const mfaRedirectPath = isSecondFactor(extras.steppedUpVia) ? null : await startMfaChallenge(ctx, user, authMethod, extras.connectionId);

  const resolvedPath = resolvePostAuthRedirectPath({ redirectPath, mfaPath: mfaRedirectPath });
  const redirectUrl = new URL(resolvedPath, appConfig.frontendUrl);

  if (!mfaRedirectPath) await setUserSession(ctx, user, authMethod, 'regular', extras);

  return navigationRedirect(ctx, redirectUrl);
};
