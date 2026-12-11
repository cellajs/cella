// review status:unreviewed

import { appConfig } from 'shared';
import { mailer } from '#/lib/mailer';
import { getRateLimiterInstance, keyPartOf, reserveAttempt } from '#/middlewares/rate-limiter/buckets';
import { log } from '#/utils/logger';
import { accountSecurityEmail } from '../../../../../../emails';

type AccountSecurityType = Parameters<typeof accountSecurityEmail.translate>[1]['type'];

/** Fire-and-forget: errors are logged, never thrown. */
export const sendAccountSecurityEmail = (
  recipient: { id?: string; email: string; name?: string; languageCode?: string },
  type: AccountSecurityType,
  details?: Record<string, string | number>,
) => {
  const lng = recipient.languageCode ?? appConfig.defaultLanguageCode;

  // Addresses and IPs stay out of the log; the type and the user id find the email.
  log[type === 'new-sign-in' ? 'info' : 'warn'](`Security email: ${type}`, recipient.id ? { userId: recipient.id } : undefined);

  mailer
    .sendEmails(accountSecurityEmail, { name: recipient.name ?? '', type, details }, [{ email: recipient.email, lng }])
    .catch((err) => log.error('Failed to send security email', { type, err }));
};

const perUserLimits = { points: 1, duration: 60 * 60 };
const perTypeLimits = { points: 20, duration: 60 * 60 };
const inboxEmailsPerUser = getRateLimiterInstance({ keyPrefix: 'securityInboxEmailUser', ...perUserLimits });
const inboxEmailsPerType = getRateLimiterInstance({ keyPrefix: 'securityInboxEmailType', ...perTypeLimits });

/** Spends the user's budget before the per-type one: one user alone cannot use up the type's ceiling. */
const inboxHasRoom = async (type: AccountSecurityType, raisedBy: string) => {
  try {
    const perUser = await reserveAttempt(inboxEmailsPerUser, `${type}:${keyPartOf('actorId', raisedBy)}`, perUserLimits);
    return perUser.allowed && (await reserveAttempt(inboxEmailsPerType, type, perTypeLimits)).allowed;
  } catch (err) {
    log.error('Security inbox throttle failed', { type, err });
    return true;
  }
};

/**
 * Sends an account security email to the app's security inbox; never rejects.
 * @param raisedBy - The user who raised a type any user can raise; without it the email is never throttled.
 */
export const sendSecurityInboxEmail = async (type: AccountSecurityType, details?: Record<string, string | number>, raisedBy?: string) => {
  if (raisedBy && !(await inboxHasRoom(type, raisedBy))) return;
  sendAccountSecurityEmail({ email: appConfig.securityEmail, name: 'Security' }, type, details);
};
