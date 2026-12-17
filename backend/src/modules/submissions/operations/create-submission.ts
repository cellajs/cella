// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { sendToSystemRoom } from '#/lib/system-room';
import { getRateLimiterInstance, keyPartOf, reserveAttempt } from '#/middlewares/rate-limiter/buckets';
import { insertSubmission } from '#/modules/submissions/submissions-queries';
import type { submissionCreateBodySchema } from '#/modules/submissions/submissions-schema';
import { findUserByEmail } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';
import { accountExistsEmail, submissionReceivedEmail, submissionResponseEmail } from '../../../../emails';

const addressEmailLimits = { points: 1, duration: 60 * 60 * 24 };
/** One form email per address a day, for every submission kind: anyone may type any address into the form. */
const addressEmails = getRateLimiterInstance({ keyPrefix: 'submissionFormEmail', ...addressEmailLimits });
const mayEmail = async (email: string) => (await reserveAttempt(addressEmails, keyPartOf('email', email), addressEmailLimits)).allowed;

/**
 * Stores a waitlist, info or contact submission and confirms it by email; a waitlist submission from an account's address
 * is not stored. The form never tells whether an address has an account or is listed already.
 */
export async function createSubmissionOp(ctx: DbContext, input: z.infer<typeof submissionCreateBodySchema>) {
  // The body schema trims and lowercases the address.
  const { email: normalizedEmail, kind, message } = input;
  const lng = appConfig.defaultLanguageCode;

  if (kind === 'waitlist') {
    const existingUser = await findUserByEmail(ctx, { email: normalizedEmail });
    if (existingUser) {
      if (await mayEmail(normalizedEmail)) {
        mailer
          .sendEmails(accountExistsEmail, { name: existingUser.name }, [{ email: normalizedEmail, lng: existingUser.languageCode }])
          .catch((err) => log.error('Failed to send account-exists email', { err }));
      }
      return;
    }
  }

  // The unique index drops a repeat of a waitlist or info submission, concurrent ones included.
  if (!(await insertSubmission(ctx, { email: normalizedEmail, kind, message }))) return;

  // The team's replies go to the address the sender typed.
  sendToSystemRoom(submissionReceivedEmail, { kind, message, email: normalizedEmail }, normalizedEmail).catch((err) =>
    log.error('Failed to notify the team of a submission', { err }),
  );

  // Reserve after the insert: a concurrent repeat that reserved first would leave the stored submission unconfirmed.
  if (!(await mayEmail(normalizedEmail))) return;
  mailer
    .sendEmails(submissionResponseEmail, { kind }, [{ email: normalizedEmail, lng }])
    .catch((err) => log.error('Failed to send submission confirmation', { err }));
}
