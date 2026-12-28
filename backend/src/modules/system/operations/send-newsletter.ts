// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { mailer } from '#/lib/mailer';
import { buildUnsubscribeLink } from '#/modules/notification/helpers/category-token';
import { withPublicImageUrls } from '#/modules/system/helpers/with-public-image-urls';
import { findNewsletterRecipients } from '#/modules/system/system-queries';
import type { sendNewsletterBodySchema } from '#/modules/system/system-schema';
import { log } from '#/utils/logger';
import { newsletterEmail } from '../../../../emails';

interface SendNewsletterInput extends z.infer<typeof sendNewsletterBodySchema> {
  toSelf: boolean;
}

/**
 * Emails subscribed members of `organizationIds` who hold one of `roles`, or only the sender for a preview (`toSelf`).
 * @throws AppError 400 `no_recipients` when no member qualifies.
 */
export async function sendNewsletterOp(ctx: UserContext, input: SendNewsletterInput) {
  const user = ctx.var.user;
  const { organizationIds, subject, content, roles, toSelf } = input;

  // A preview goes only to the sender and ignores `organizationIds`.
  const recipientRows = toSelf
    ? [{ userId: user.id, email: user.email, name: user.name }]
    : await findNewsletterRecipients(ctx, { organizationIds, roles });

  if (!recipientRows.length) throw new AppError(400, 'no_recipients', 'warn');

  const recipients = recipientRows.map(({ userId, ...recipient }) => ({
    ...recipient,
    lng: user.languageCode,
    unsubscribeLink: buildUnsubscribeLink(userId, 'newsletter'),
  }));

  const staticProps = { content: withPublicImageUrls(content), subject, showTestNotice: toSelf };
  await mailer.sendEmails(newsletterEmail, staticProps, recipients, user.email);

  log.info('Newsletter sent', { count: recipients.length });
}
