// review:unreviewed

import { appConfig } from 'shared';
import { EmailButton, EmailLayout, EmailParagraph } from '../components';
import { i18n, plainText } from '../i18n';
import { endingFor } from '../shared-texts';
import { defineEmailTemplate } from '../types';

/** Tells an address on the waitlist that it may sign up; the sign-in page emails the sign-up link, so this email holds none. */
export const waitlistApprovedEmail = defineEmailTemplate<Record<string, never>>()({
  name: 'waitlist-approved',
  translate(lng) {
    return {
      subject: i18n.t('backend:email.waitlist_approved.subject', { lng, ...plainText }),
      previewText: i18n.t('backend:email.waitlist_approved.preview', { lng, ...plainText }),
      headerHtml: i18n.t('backend:email.waitlist_approved.title', { lng }),
      bodyHtml: i18n.t('backend:email.waitlist_approved.text', { lng }),
      buttonText: i18n.t('c:sign_up', { lng }),
      signUpUrl: `${appConfig.frontendUrl}/auth/authenticate`,
      endingHtml: endingFor(lng, 'reply'),
    };
  },
  component({ previewText, headerHtml, bodyHtml, buttonText, signUpUrl, endingHtml, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        <EmailParagraph html={bodyHtml} />
        <EmailButton href={signUpUrl}>{buttonText}</EmailButton>
      </EmailLayout>
    );
  },
  preview: { statics: {}, recipient: {} },
});
