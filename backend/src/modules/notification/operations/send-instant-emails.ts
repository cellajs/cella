import { appConfig } from 'shared';
import { textFromDocument } from 'shared/documents/text-from-block';
import { buildNotificationLink } from 'shared/notification-link';
import { baseDb } from '#/db/db';
import { mailer } from '#/lib/mailer';
import type { NotificationSubjectRow } from '#/lib/module';
import { commentEmail } from '#/modules/notification/emails/comment-email';
import { mentionEmail } from '#/modules/notification/emails/mention-email';
import { buildUnsubscribeLink } from '#/modules/notification/helpers/category-token';
import { htmlToExcerpt } from '#/modules/notification/helpers/render-digest-html';
import { instantEmailKinds } from '#/modules/notification/notification-kinds';
import {
  findChannelsMinimal,
  findUsersMinimal,
  findVerifiedRecipients,
  stampNotificationsEmailed,
  type WrittenNotification,
} from '#/modules/notification/notification-queries';
import { findContextNames } from '#/modules/notification/notification-sources';
import { log } from '#/utils/logger';
import { pick } from '#/utils/pick';

const excerptLength = 250;

/** Runs from the fan-out, outside any request. */
const dbCtx = { var: { db: baseDb } };

/**
 * Emails the `instantEmailKinds` rows to each recipient with a verified address who keeps that category on.
 * Only an emailed row is stamped `emailedAt`: any other row, a failed send included, stays for the digest.
 */
export async function sendInstantEmails(rows: WrittenNotification[], subjects: Map<string, NotificationSubjectRow>): Promise<void> {
  const kinds = instantEmailKinds();
  const instant = rows.filter((row) => kinds.includes(row.kind));
  if (instant.length === 0) return;

  const recipients = await findVerifiedRecipients(dbCtx, { userIds: instant.map((row) => row.userId) });
  const byUser = new Map(recipients.map((row) => [row.id, row]));
  const sendable = instant.filter((row) => {
    const user = byUser.get(row.userId);
    return row.kind === 'mention' ? user?.mentionEmails : user?.commentEmails;
  });
  if (sendable.length === 0) return;

  const actors = await findUsersMinimal(dbCtx, { userIds: sendable.map((row) => row.actorId).filter((id): id is string => id !== null) });
  const channels = await findChannelsMinimal(dbCtx, { channelIds: sendable.map((row) => row.channelId) });
  const contextNames = await findContextNames(sendable.map((row) => ({ ...row, id: row.contextId })));

  let emailed = 0;

  for (const notification of sendable) {
    const user = byUser.get(notification.userId);
    const subject = subjects.get(notification.subjectId);
    if (!user || !subject) continue;

    try {
      const statics = {
        actorName: notification.actorId ? (actors.get(notification.actorId)?.name ?? '') : '',
        channelName: channels.get(notification.channelId)?.name ?? '',
      };
      const recipient = {
        email: user.email,
        lng: user.languageCode,
        name: user.name,
        subjectName: contextNames.get(notification.contextId) ?? '',
        excerpt: htmlToExcerpt(descriptionText(subject.description), excerptLength),
        link: buildNotificationLink(appConfig.frontendUrl, {
          ...pick(notification, ['tenantId', 'organizationId', 'channelId', 'channelType', 'productType', 'subjectId', 'contextId']),
          nid: notification.id,
        }),
      };

      if (notification.kind === 'mention') {
        await mailer.sendEmails(mentionEmail, statics, [{ ...recipient, unsubscribeLink: buildUnsubscribeLink(user.id, 'mention') }]);
      } else {
        await mailer.sendEmails(commentEmail, { ...statics, reply: notification.kind === 'reply' }, [
          { ...recipient, unsubscribeLink: buildUnsubscribeLink(user.id, 'comment') },
        ]);
      }
      // Per send: a process that stops in the loop leaves only the row in flight for the digest to email again.
      await stampNotificationsEmailed(dbCtx, { ids: [notification.id] });
      emailed++;
    } catch (err) {
      log.error('Instant notification email or its stamp failed', { err, notificationId: notification.id });
    }
  }

  if (emailed > 0) log.info('Instant notification emails sent', { count: emailed });
}

/** A block document flattens to plain text; legacy HTML passes through. */
function descriptionText(description: NotificationSubjectRow['description']): string {
  if (!description) return '';
  return textFromDocument(description) ?? description;
}
