import type { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { sendToSystemRoom } from '#/lib/system-room';
import { getRateLimiterInstance, reserveAttempt, subjectSegment } from '#/middlewares/rate-limiter/helpers';
import { insertRequest } from '#/modules/requests/requests-queries';
import type { requestCreateBodySchema } from '#/modules/requests/requests-schema';
import { findUserByEmail } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';
import { accountExistsEmail, requestReceivedEmail, requestResponseEmail } from '../../../../emails';

const addressMailLimits = { points: 1, duration: 60 * 60 * 24 };
/** One form mail per address a day, for every request kind: anyone may type any address into the form. */
const addressMails = getRateLimiterInstance({ keyPrefix: 'requestFormMail', ...addressMailLimits });
const mayMail = async (email: string) => (await reserveAttempt(addressMails, subjectSegment('email', email), addressMailLimits)).granted;

type CreateRequestInput = z.infer<typeof requestCreateBodySchema>;

/**
 * Stores a waitlist, info or contact request and confirms it by mail; a waitlist request from an account's address
 * is not stored. The form never tells whether an address has an account or is listed already.
 */
export async function createRequestOp(ctx: DbContext, input: CreateRequestInput) {
  // The body schema trims and lowercases the address.
  const { email: normalizedEmail, kind, message } = input;
  const lng = appConfig.defaultLanguageCode;

  if (kind === 'waitlist') {
    const existingUser = await findUserByEmail(ctx, { email: normalizedEmail });
    if (existingUser) {
      if (await mayMail(normalizedEmail)) {
        mailer
          .sendEmails(accountExistsEmail, { name: existingUser.name }, [{ email: normalizedEmail, lng: existingUser.languageCode }])
          .catch((err) => log.error('Failed to send account-exists email', { err }));
      }
      return;
    }
  }

  // The unique index drops a repeat of a waitlist or info request, concurrent ones included.
  if (!(await insertRequest(ctx, { email: normalizedEmail, kind, message }))) return;

  // The team's replies go to the address the requester typed.
  sendToSystemRoom(requestReceivedEmail, { kind, message, email: normalizedEmail }, normalizedEmail).catch((err) =>
    log.error('Failed to notify the team of a request', { err }),
  );

  // Reserve after the insert: a concurrent repeat that reserved first would leave the stored request unconfirmed.
  if (!(await mayMail(normalizedEmail))) return;
  mailer
    .sendEmails(requestResponseEmail, { kind }, [{ email: normalizedEmail, lng }])
    .catch((err) => log.error('Failed to send request confirmation', { err }));
}
