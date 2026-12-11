// review status:unreviewed

import { EmailButton, EmailGreeting, EmailLayout, EmailNote, EmailParagraph } from '../components';
import { i18n, plainText } from '../i18n';
import { endingFor, linkExpiresText } from '../shared-texts';
import { defineEmailTemplate, plainParam } from '../types';

interface OAuthVerificationStatic {
  name: string;
  verificationLink: string;
  providerEmail: string;
  providerName: string;
  /** A sign-up whose account the click creates; false connects the provider account to an existing account. */
  isNewUser: boolean;
}

export const oauthVerificationEmail = defineEmailTemplate<OAuthVerificationStatic>()({
  name: 'oauth-verification',
  translate(lng, { name, verificationLink, providerEmail, providerName, isNewUser }, param = plainParam) {
    const keyBase = isNewUser ? 'backend:email.oauth_verification.signup' : 'backend:email.oauth_verification';
    return {
      subject: i18n.t(`${keyBase}.subject`, { lng, provider: providerName, ...plainText }),
      previewText: i18n.t(`${keyBase}.preview`, { lng, provider: providerName, ...plainText }),
      headerHtml: i18n.t(`${keyBase}.preview`, { lng, provider: providerName }),
      hiText: name ? i18n.t('backend:email.hi', { lng, name, ...plainText }) : '',
      bodyHtml: i18n.t(`${keyBase}.text`, { lng, email: param('email'), providerEmail, provider: providerName, name }),
      buttonText: i18n.t(`${keyBase}.verify`, { lng, provider: providerName, ...plainText }),
      expiresText: linkExpiresText(lng, 'oauth-verification'),
      endingHtml: endingFor(lng, 'ignore'),
      verificationLink,
    };
  },
  component({ previewText, headerHtml, hiText, bodyHtml, buttonText, expiresText, endingHtml, verificationLink, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        {hiText && <EmailGreeting>{hiText}</EmailGreeting>}
        <EmailParagraph html={bodyHtml} />
        <EmailButton href={verificationLink}>{buttonText}</EmailButton>
        <EmailNote>{expiresText}</EmailNote>
      </EmailLayout>
    );
  },
  requestDetails: true,
  preview: {
    statics: {
      verificationLink: 'https://example.com/verify',
      name: 'Emily',
      providerEmail: 'jane@gmail.com',
      providerName: 'Google',
      isNewUser: false,
    },
    recipient: {},
  },
});
