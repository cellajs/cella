// review:unreviewed

import { appConfig } from 'shared';
import type { RequestContext } from '#/core/context';
import { type AuthMethod, isSecondFactor } from '#/modules/auth/core/auth-methods';
import { navigationRedirect, resolvePostAuthRedirectPath } from '#/modules/auth/core/general/helpers/redirect-path';
import { requireSystemAdminAddress, type SessionExtras, setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { startMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';
import type { UserWithActorTimes } from '#/modules/user/helpers/select';

/**
 * Ends every browser-navigated sign-in of a first-factor method: in an MFA challenge, or in a session when MFA is off
 * or `extras` holds a second factor already proven.
 * @throws AppError 403 `system_access_forbidden` before any challenge, for a system admin outside the IP allow-list.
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
