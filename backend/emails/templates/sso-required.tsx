// review:reviewed by:flipvanhaaren (2026-12-13, fa48a06f)

import { EmailButton, EmailGreeting, EmailLayout, EmailParagraph } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { endingFor } from '../shared-texts';
import { defineEmailTemplate } from '../types';

interface SsoRequiredStatic {
  name: string;
  /** The display name of the connection the account signs in through. */
  institution: string;
  /** The connection's sign-in entry on the frontend. */
  entryUrl: string;
}

/** Replies to a magic link request for an address that must sign in through SSO; the form responds to any address alike. */
export const ssoRequiredEmail = defineEmailTemplate<SsoRequiredStatic>()({
  name: 'sso-required',
  translate(lng, { name, institution, entryUrl }) {
    return {
      subject: emailI18n.t('backend:email.sso_required.subject', { lng, institution, ...plainText }),
      previewText: emailI18n.t('backend:email.sso_required.preview', { lng, institution, ...plainText }),
      headerHtml: emailI18n.t('backend:email.sso_required.title', { lng }),
      hiText: name ? emailI18n.t('backend:email.hi', { lng, name, ...plainText }) : '',
      bodyHtml: emailI18n.t('backend:email.sso_required.text', { lng, institution }),
      buttonText: emailI18n.t('c:sign_in_with_institution', { lng, institution, ...plainText }),
      entryUrl,
      endingHtml: endingFor(lng, 'no_change'),
    };
  },
  component({ previewText, headerHtml, hiText, bodyHtml, buttonText, entryUrl, endingHtml, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        {hiText && <EmailGreeting>{hiText}</EmailGreeting>}
        <EmailParagraph html={bodyHtml} />
        <EmailButton href={entryUrl}>{buttonText}</EmailButton>
      </EmailLayout>
    );
  },
  requestDetails: true,
  preview: {
    statics: { name: 'Emily', institution: 'Hogeschool Utrecht', entryUrl: 'https://example.com/auth/sso/connection-id' },
    recipient: {},
  },
});
