// review:flipvanhaaren status:reviewed (2026-12-13, 36cc3d26)

import { appConfig } from 'shared';
import type { DeliveryNoteStatic } from '../chat-text';
import { EmailLayout, EmailParagraph, EmailText } from '../components';
import { requestOrigin } from '../frame';
import { i18n, plainText } from '../i18n';
import { escapeString } from '../renderer/escape-string';
import { defineEmailTemplate } from '../types';
import type { RequestKind } from './request-was-sent';

interface RequestReceivedStatic extends DeliveryNoteStatic {
  kind: RequestKind;
  email: string;
  message: string | null;
}

/** Notifies the team of a waitlist signup, info request or contact form submission. */
export const requestReceivedEmail = defineEmailTemplate<RequestReceivedStatic>()({
  name: 'request-was-sent-admin',
  translate(lng, { kind, email, message, deliveryNote }) {
    const subject = i18n.t(`backend:email.received_request.${kind}`, { lng, ...plainText });
    return {
      subject,
      previewText: subject,
      headerHtml: i18n.t(`backend:email.received_request.${kind}`, { lng }),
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
    const open = { label: i18n.t('backend:chat.request.open', { lng, ...plainText }), href: `${appConfig.frontendUrl}/system/requests` };
    const reply = { label: i18n.t('backend:chat.request.reply', { lng, ...plainText }), href: `mailto:${email}` };
    return {
      headlineHtml: i18n.t(`backend:chat.request.${kind}`, { email, lng }),
      quote: message,
      // Only a contact request holds a message to answer; the headline links the address for the other kinds.
      links: kind === 'contact' ? [reply, open] : [open],
      note: requestOrigin(lng, details),
    };
  },
  requestDetails: true,
  preview: { statics: { kind: 'contact', email: 'test@example.com', message: 'Hello' }, recipient: {} },
});
