// review:reviewed by:flipvanhaaren (2026-12-13, 4c946106)

import { EmailLayout, EmailText, SafeHtml } from '../components';
import { emailI18n } from '../email-i18n';
import { newsletterContentStyles } from '../styles';
import { defineEmailTemplate, type EmailRecipient } from '../types';

interface NewsletterStatic {
  content: string;
  subject: string;
  showTestNotice?: boolean;
}

interface NewsletterRecipient extends EmailRecipient {
  unsubscribeLink: string;
}

export const newsletterEmail = defineEmailTemplate<NewsletterStatic, NewsletterRecipient>()({
  name: 'newsletter',
  translate(lng, { content, subject, showTestNotice }) {
    return {
      subject,
      previewText: subject,
      headerHtml: emailI18n.t('backend:email.newsletter.title', { lng }),
      unsubscribeText: emailI18n.t('backend:email.unsubscribe', { lng }),
      content,
      showTestNotice: showTestNotice ?? false,
    };
  },
  component({ previewText, headerHtml, unsubscribeText, content, showTestNotice, unsubscribeLink, frame }) {
    return (
      <EmailLayout
        frame={frame}
        previewText={previewText}
        headerHtml={headerHtml}
        wide
        headChildren={<style>{newsletterContentStyles}</style>}
        unsubscribe={{ label: unsubscribeText, href: unsubscribeLink }}
      >
        {showTestNotice && <EmailText>THIS IS A TEST</EmailText>}
        <SafeHtml html={content} policy="richText" as="div" className="bn-email-content" />
      </EmailLayout>
    );
  },
  listUnsubscribe: 'unsubscribeLink',
  preview: {
    statics: { content: '<p>Test content</p>', subject: 'Monthly newsletter', showTestNotice: false },
    recipient: { unsubscribeLink: 'https://example.com/unsubscribe' },
  },
});
