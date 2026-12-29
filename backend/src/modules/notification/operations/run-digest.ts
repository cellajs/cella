// review:unreviewed

import { baseDb } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { digestEmail } from '#/modules/notification/emails/digest-email';
import { buildUnsubscribeLink } from '#/modules/notification/helpers/category-token';
import { renderSectionsHtml } from '#/modules/notification/helpers/render-digest-html';
import { findDueDigestRecipients, settleDigestWindow } from '#/modules/notification/notification-queries';
import { buildDigestForUser } from '#/modules/notification/operations/build-digest';
import { log } from '#/utils/logger';

/** Recipients one query takes: a run reads batch after batch until nobody is due or its budget ends. */
const recipientsPerBatch = 500;

/** No recipient starts past the budget: one recipient's Brevo retries can take 5 min, and the job expires at 15. */
const runBudgetMs = 8 * 60 * 1000;

/** Hour (UTC) at which digests go out, the same for every user. */
const sendHourUtc = 7;

/** Weekday for weekly digests (1 = Monday … 5 = Friday). */
const weeklyIsoWeekday = 5;

/** Runs from the digest job, outside any request. */
const dbCtx = { var: { db: baseDb } };

/**
 * One hourly digest run; a missed hour or a failed send is picked up by the next run.
 * A weekly recipient no run of the weekly day reaches waits a week, and that digest window reaches 8 days back.
 * Only a crash between a send and its `lastDigestAt` stamp emails one digest window twice.
 */
export async function runDigest(now: Date = new Date()): Promise<{ sent: number; skipped: number }> {
  // The wall clock, since a test passes a `now` of its own.
  const deadline = Date.now() + runBudgetMs;
  if (now.getUTCHours() < sendHourUtc) return { sent: 0, skipped: 0 };

  const runAt = now.toISOString();
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);

  const includeWeekly = isoWeekday(now) === weeklyIsoWeekday;

  let sent = 0;
  let skipped = 0;
  let considered = 0;
  let outOfTime = false;
  // A failed recipient stays due: the next batch starts after the last user id, and the next run tries it again.
  let afterUserId: string | undefined;

  do {
    const due = await findDueDigestRecipients(dbCtx, {
      runAt,
      dayStart: dayStart.toISOString(),
      includeWeekly,
      limit: recipientsPerBatch,
      afterUserId,
    });
    considered += due.length;

    for (const recipient of due) {
      if (Date.now() > deadline) {
        outOfTime = true;
        break;
      }
      try {
        const { userId, languageCode } = recipient;
        const sections = await buildDigestForUser(dbCtx, { userId, since: recipient.windowStart, before: runAt, lng: languageCode });

        // An empty digest window is settled too: the recipient is not re-evaluated all day.
        if (sections.length === 0) {
          skipped++;
        } else {
          await mailer.sendEmails(digestEmail, { daily: recipient.digest === 'daily' }, [
            {
              email: recipient.email,
              lng: languageCode,
              name: recipient.name,
              sectionsHtml: renderSectionsHtml(sections, languageCode),
              unsubscribeLink: buildUnsubscribeLink(userId, 'digest'),
            },
          ]);
          sent++;
        }

        await settleDigestWindow(dbCtx, { userId, ranAt: runAt });
      } catch (error) {
        // One bad recipient must not stop the run; the digest window stays open and retries next run.
        log.error('Digest failed for recipient', { error, userId: recipient.userId });
      }
    }

    afterUserId = due.length === recipientsPerBatch ? due[due.length - 1].userId : undefined;
  } while (afterUserId && !outOfTime);

  if (outOfTime) log.warn('Digest run out of time, the rest wait for the next run', { sent, skipped });
  log.info('Digest run complete', { sent, skipped, considered });
  return { sent, skipped };
}

/** ISO weekday in UTC, 1 = Monday … 7 = Sunday. */
function isoWeekday(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}
