// review:reviewed by:flipvanhaaren (2026-12-13, a14b72e6)

import { EmailGreeting, EmailLayout, EmailParagraph, EmailText } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { defineEmailTemplate } from '../types';

interface StepUpStatic {
  code: string;
  name: string;
}

// The code stays out of the subject and preview, which lock screens and email lists show to anyone nearby.
const codeStyle = { fontSize: '1.75rem', fontWeight: 700, letterSpacing: '0.3em', textAlign: 'center', margin: '1.5rem 0' } as const;

/** The step-up code with the asking browser, country and time, for a reader talked into sharing the code. */
export const stepUpEmail = defineEmailTemplate<StepUpStatic>()({
  name: 'step-up',
  translate(lng, { code, name }) {
    return {
      subject: emailI18n.t('backend:email.step_up.subject', { lng, ...plainText }),
      previewText: emailI18n.t('backend:email.step_up.preview', { lng, ...plainText }),
      headerHtml: emailI18n.t('backend:email.step_up.title', { lng }),
      hiText: name ? emailI18n.t('backend:email.hi', { lng, name, ...plainText }) : '',
      bodyHtml: emailI18n.t('backend:email.step_up.text', { lng }),
      endingHtml: emailI18n.t('backend:email.step_up.not_you', { lng }),
      code,
    };
  },
  component({ previewText, headerHtml, hiText, bodyHtml, endingHtml, code, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        {hiText && <EmailGreeting>{hiText}</EmailGreeting>}
        <EmailParagraph html={bodyHtml} />
        <EmailText style={codeStyle}>{code}</EmailText>
      </EmailLayout>
    );
  },
  requestDetails: true,
  preview: { statics: { code: '482913', name: 'Emily' }, recipient: {} },
});
