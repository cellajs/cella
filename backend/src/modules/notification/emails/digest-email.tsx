// review:unreviewed

import { EmailGreeting, EmailLayout, EmailText, SafeHtml } from '../../../../emails/components';
import { emailI18n, plainText } from '../../../../emails/email-i18n';
import { defineEmailTemplate, type EmailRecipient, plainParam } from '../../../../emails/types';

interface DigestStatic {
  daily: boolean;
}

/** `sectionsHtml` is HTML Brevo prints as is; `renderSectionsHtml` and `describeDigestRow` escape its user text. */
interface DigestRecipient extends EmailRecipient {
  name: string;
  sectionsHtml: string;
  unsubscribeLink: string;
}

/** The daily or weekly digest: a recipient's unread notifications in sections per channel. */
export const digestEmail = defineEmailTemplate<DigestStatic, DigestRecipient>()({
  name: 'digest',
  translate(lng, { daily }, param = plainParam) {
    const key = daily ? 'daily' : 'weekly';
    return {
      subject: emailI18n.t(`c:email.digest.${key}.subject`, { lng }),
      previewText: emailI18n.t(`c:email.digest.${key}.preview`, { lng }),
      headerHtml: emailI18n.t(`c:email.digest.${key}.title`, { lng }),
      hiText: emailI18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      introText: emailI18n.t('c:email.digest.intro', { lng }),
      unsubscribeText: emailI18n.t('c:email.unsubscribe_digest', { lng }),
    };
  },
  component({ previewText, headerHtml, hiText, introText, unsubscribeText, sectionsHtml, unsubscribeLink, frame }) {
    return (
      <EmailLayout
        frame={frame}
        previewText={previewText}
        headerHtml={headerHtml}
        wide
        unsubscribe={{ label: unsubscribeText, href: unsubscribeLink }}
      >
        <EmailGreeting>{hiText}</EmailGreeting>
        <EmailText>{introText}</EmailText>
        <SafeHtml html={sectionsHtml} policy="richText" as="div" />
      </EmailLayout>
    );
  },
  htmlParams: { sectionsHtml: 'richText' },
  listUnsubscribe: 'unsubscribeLink',
  preview: {
    statics: { daily: false },
    recipient: {
      name: 'Emily',
      sectionsHtml: '<h3>Design 101</h3><ul><li>2 new mentions</li><li>5 new posts</li></ul>',
      unsubscribeLink: 'https://example.com/unsubscribe',
    },
  },
});
