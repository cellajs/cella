// review:unreviewed

import { appConfig } from 'shared';
import { baseDb } from '#/db/db';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { countEmailedDevices, stampDeviceEmailed } from '#/modules/auth/core/devices/devices-queries';
import { authMethodLabels } from '#/modules/auth/core/general/helpers/auth-method-labels';
import { sendAccountSecurityEmail, sendSecurityInboxEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import type { SignInContext } from '#/modules/auth/core/sessions/helpers/sign-in-context';
import type { UserModel } from '#/modules/user/user-db';
import { isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

/** A browser the user had not signed in from, with the sign-in before this one (null for a brand-new account). */
export interface NewDevice {
  deviceIdHash: string;
  previousSignInAt: string | null;
}

interface SignInEmail {
  user: UserModel;
  isSystemAdmin: boolean;
  context: SignInContext;
  authMethod: AuthMethod;
  newDevice: NewDevice | null;
}

/** Sign-ins through the inbox: a second email tells the user nothing, and an intruder in the inbox deletes it. */
const inboxMethods: AuthMethod[] = ['magic', 'email'];

/** Emails per user per `newSignInEmailWindow`, for browsers that drop cookies on exit. */
const newSignInEmailBudget = 3;
const newSignInEmailWindow = new TimeSpan(24, 'h');

/** Sign-in emails go out fire-and-forget, without a request, on the base pool. */
const dbCtx = { var: { db: baseDb } };

/** Sends the security emails of a completed sign-in; an email failure never undoes the sign-in. */
export const sendSignInEmails = ({ user, isSystemAdmin, context, authMethod, newDevice }: SignInEmail) => {
  // Skipped in development, where every local sign-in would email the security inbox.
  if (isSystemAdmin && appConfig.mode !== 'development') {
    void sendSecurityInboxEmail('sysadmin-signin', { email: user.email, ip: context.rawIp ?? 'unknown' });
  }

  if (newDevice) void sendNewSignInEmail({ user, authMethod, newDevice });
};

/** Emails the user about a sign-in from a browser they had not used before; never throws. */
export const sendNewSignInEmail = async ({ user, authMethod, newDevice }: Pick<SignInEmail, 'user' | 'authMethod'> & { newDevice: NewDevice }) => {
  if (!newDevice.previousSignInAt || inboxMethods.includes(authMethod)) return;

  try {
    const sent = await countEmailedDevices(dbCtx, { userId: user.id, since: isoDateAgo(newSignInEmailWindow) });

    if (sent >= newSignInEmailBudget) {
      log.info('New sign-in email skipped: daily budget spent', { userId: user.id });
      return;
    }

    await stampDeviceEmailed(dbCtx, { userId: user.id, deviceIdHash: newDevice.deviceIdHash });

    // Country, browser and time come with the email's request details: this runs inside the sign-in's request.
    sendAccountSecurityEmail(user, 'new-sign-in', { authMethod: authMethodLabels[authMethod] });
  } catch (err) {
    log.error('Failed to send new sign-in email', { userId: user.id, err });
  }
};
