// review:flipvanhaaren status:reviewed (2026-12-13, f0e3c1bc)

import { appConfig } from 'shared';
import { EmailButton, EmailGreeting, EmailLayout, EmailParagraph } from '../components';
import { i18n, plainText } from '../i18n';
import { endingFor } from '../shared-texts';
import { defineEmailTemplate } from '../types';

interface AccountExistsStatic {
  name: string;
}

/** Answers a waitlist request from an account's address; the form answers any address alike, and nothing is stored. */
export const accountExistsEmail = defineEmailTemplate<AccountExistsStatic>()({
  name: 'account-exists',
  translate(lng, { name }) {
    return {
      subject: i18n.t('backend:email.account_exists.subject', { lng, ...plainText }),
      previewText: i18n.t('backend:email.account_exists.preview', { lng, ...plainText }),
      headerHtml: i18n.t('backend:email.account_exists.title', { lng }),
      hiText: name ? i18n.t('backend:email.hi', { lng, name, ...plainText }) : '',
      bodyHtml: i18n.t('backend:email.account_exists.text', { lng }),
      buttonText: i18n.t('c:sign_in', { lng }),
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
