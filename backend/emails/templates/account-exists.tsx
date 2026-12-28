// review:reviewed by:flipvanhaaren (2026-12-13, f0e3c1bc)

import { appConfig } from 'shared';
import { EmailButton, EmailGreeting, EmailLayout, EmailParagraph } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { endingFor } from '../shared-texts';
import { defineEmailTemplate } from '../types';

interface AccountExistsStatic {
  name: string;
}

/** Replies to a waitlist entry from an account's address; the form responds to any address alike, and nothing is stored. */
export const accountExistsEmail = defineEmailTemplate<AccountExistsStatic>()({
  name: 'account-exists',
  translate(lng, { name }) {
    return {
      subject: emailI18n.t('backend:email.account_exists.subject', { lng, ...plainText }),
      previewText: emailI18n.t('backend:email.account_exists.preview', { lng, ...plainText }),
      headerHtml: emailI18n.t('backend:email.account_exists.title', { lng }),
      hiText: name ? emailI18n.t('backend:email.hi', { lng, name, ...plainText }) : '',
      bodyHtml: emailI18n.t('backend:email.account_exists.text', { lng }),
      buttonText: emailI18n.t('c:sign_in', { lng }),
      signInUrl: `${appConfig.frontendUrl}/auth/authenticate`,
      endingHtml: endingFor(lng, 'ignore'),
    };
  },
  component({ previewText, headerHtml, hiText, bodyHtml, buttonText, signInUrl, endingHtml, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        {hiText && <EmailGreeting>{hiText}</EmailGreeting>}
        <EmailParagraph html={bodyHtml} />
        <EmailButton href={signInUrl}>{buttonText}</EmailButton>
      </EmailLayout>
    );
  },
  requestDetails: true,
  preview: { statics: { name: 'Emily' }, recipient: {} },
});
