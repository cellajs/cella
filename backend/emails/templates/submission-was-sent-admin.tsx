// review:reviewed by:flipvanhaaren (2026-12-13, 36cc3d26)

import { appConfig } from 'shared';
import type { DeliveryNoteStatic } from '../chat-text';
import { EmailLayout, EmailParagraph, EmailText } from '../components';
import { sourceDetailsLine } from '../frame';
import { i18n, plainText } from '../i18n';
import { escapeString } from '../renderer/escape-string';
import { defineEmailTemplate } from '../types';
import type { SubmissionKind } from './submission-was-sent';

interface SubmissionReceivedStatic extends DeliveryNoteStatic {
  kind: SubmissionKind;
  email: string;
  message: string | null;
}

/** Notifies the team of a submission: a waitlist signup, an info request or a contact form message. */
export const submissionReceivedEmail = defineEmailTemplate<SubmissionReceivedStatic>()({
  name: 'submission-was-sent-admin',
  translate(lng, { kind, email, message, deliveryNote }) {
    const subject = i18n.t(`backend:email.received_submission.${kind}`, { lng, ...plainText });
    return {
      subject,
      previewText: subject,
      headerHtml: i18n.t(`backend:email.received_submission.${kind}`, { lng }),
      email,
      message,
      endingHtml: deliveryNote,
    };
  },
  component({ previewText, headerHtml, email, message, endingHtml, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        <EmailText>Email: {email}</EmailText>
        {message && <EmailParagraph html={message.split(/\r?\n/).map(escapeString).join('<br>')} />}
      </EmailLayout>
    );
  },
  chat(lng, { kind, email, message }, details) {
    const open = { label: i18n.t('backend:chat.submission.open', { lng, ...plainText }), href: `${appConfig.frontendUrl}/system/submissions` };
    const reply = { label: i18n.t('backend:chat.submission.reply', { lng, ...plainText }), href: `mailto:${email}` };
    return {
      headlineHtml: i18n.t(`backend:chat.submission.${kind}`, { email, lng }),
      quote: message,
      // Only a contact submission holds a message to reply to; the headline links the address for the other kinds.
      links: kind === 'contact' ? [reply, open] : [open],
      note: sourceDetailsLine(lng, details),
    };
  },
  requestDetails: true,
  preview: { statics: { kind: 'contact', email: 'test@example.com', message: 'Hello' }, recipient: {} },
});
