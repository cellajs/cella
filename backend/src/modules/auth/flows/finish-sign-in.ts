// review:unreviewed

import { appConfig } from 'shared';
import type { RequestContext } from '#/core/context';
import { type AuthMethod, isSecondFactor } from '#/modules/auth/core/auth-methods';
import { navigationRedirect, resolvePostAuthRedirectPath } from '#/modules/auth/core/general/helpers/redirect-path';
import { requireSystemAdminAddress, type SessionExtras, setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { startMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';

/**
 * Completes a browser-navigated first-factor sign-in by starting an MFA challenge or creating a session.
 * @throws AppError 403 `system_access_forbidden` before any MFA challenge for a system admin outside the IP allow-list.
 */
export const finishSignIn = async (
  ctx: RequestContext,
  user: UserWithActorTimes,
  authMethod: AuthMethod,
  redirectPath?: string | null,
  extras: SessionExtras = {},
) => {
  const isSystemAdmin = await requireSystemAdminAddress(ctx, user);
  // An institution's MFA never stands in for a system admin's own factor.
  const { steppedUpVia, steppedUpAt, ...unproven } = extras;
  const sessionExtras: SessionExtras = isSystemAdmin && steppedUpVia === 'sso' ? unproven : extras;

  const mfaRedirectPath = isSecondFactor(sessionExtras.steppedUpVia)
    ? null
    : await startMfaChallenge(ctx, user, authMethod, sessionExtras.connectionId);

  const resolvedPath = resolvePostAuthRedirectPath({ redirectPath, mfaPath: mfaRedirectPath });
  const redirectUrl = new URL(resolvedPath, appConfig.frontendUrl);

  if (!mfaRedirectPath) await setUserSession(ctx, user, authMethod, 'regular', sessionExtras);

  return navigationRedirect(ctx, redirectUrl);
};
