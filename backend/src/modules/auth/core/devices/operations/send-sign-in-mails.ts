import { appConfig } from 'shared';
import { baseDb } from '#/db/db';
import { countMailedDevices, stampDeviceMailed } from '#/modules/auth/core/devices/devices-queries';
import { sendAccountSecurityEmail, sendSecurityInboxEmail } from '#/modules/auth/core/general/helpers/send-account-security-email';
import { strategyLabels } from '#/modules/auth/core/general/helpers/strategy-labels';
import type { SignInContext } from '#/modules/auth/core/sessions/helpers/sign-in-context';
import type { AuthStrategy } from '#/modules/auth/core/strategies';
import type { UserModel } from '#/modules/user/user-db';
import { isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

/** A browser the user had not signed in from, with the sign-in before this one (null for a brand-new account). */
export type NewDevice = { deviceIdHash: string; previousSignInAt: string | null };

type SignInMail = {
  user: UserModel;
  isSystemAdmin: boolean;
  context: SignInContext;
  strategy: AuthStrategy;
  newDevice: NewDevice | null;
};

/** Sign-ins through the inbox: a second mail tells the user nothing, and an intruder in the inbox deletes it. */
const inboxStrategies: AuthStrategy[] = ['magic', 'email'];

/** Mails per user per `newSignInMailWindow`, for browsers that drop cookies on exit; only mails actually sent count. */
const newSignInMailBudget = 3;
const newSignInMailWindow = new TimeSpan(24, 'h');

/** Sign-in mails go out fire-and-forget, without a request, on the base pool. */
const dbCtx = { var: { db: baseDb } };

/** Sends the security mails of a completed sign-in; a mail failure never undoes the sign-in. */
export const sendSignInMails = ({ user, isSystemAdmin, context, strategy, newDevice }: SignInMail) => {
  // Skipped in development, where every local sign-in would mail the security inbox.
  if (isSystemAdmin && appConfig.mode !== 'development') {
    sendSecurityInboxEmail('sysadmin-signin', { email: user.email, ip: context.rawIp ?? 'unknown' });
  }

  if (newDevice) void sendNewSignInMail({ user, strategy, newDevice });
};

/** Mails the user about a sign-in from a browser they had not used before; never throws. */
export const sendNewSignInMail = async ({ user, strategy, newDevice }: Pick<SignInMail, 'user' | 'strategy'> & { newDevice: NewDevice }) => {
  if (!newDevice.previousSignInAt || inboxStrategies.includes(strategy)) return;

  try {
    const sent = await countMailedDevices(dbCtx, { userId: user.id, since: isoDateAgo(newSignInMailWindow) });

    if (sent >= newSignInMailBudget) {
      log.info('New sign-in mail skipped: daily budget spent', { userId: user.id });
      return;
    }

    await stampDeviceMailed(dbCtx, { userId: user.id, deviceIdHash: newDevice.deviceIdHash });

    // Country, browser and time come with the mail's request details: this runs inside the sign-in's request.
    sendAccountSecurityEmail(user, 'new-sign-in', { strategy: strategyLabels[strategy] });
  } catch (err) {
    log.error('Failed to send new sign-in mail', { userId: user.id, err });
  }
};
