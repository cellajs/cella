// review:reviewed by:flipvanhaaren (2026-12-13, 615e6c45)

import type { submissionKinds } from '#/modules/submissions/submissions-db';
import { EmailLayout, EmailParagraph } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { endingFor } from '../shared-texts';
import { defineEmailTemplate } from '../types';

export type SubmissionKind = (typeof submissionKinds)[number];

interface SubmissionResponseStatic {
  kind: SubmissionKind;
}

/** Confirms a submission; the email never repeats what was typed, since anyone can type any address into the form. */
export const submissionResponseEmail = defineEmailTemplate<SubmissionResponseStatic>()({
  name: 'submission-was-sent',
  translate(lng, { kind }) {
    const subject = emailI18n.t(`backend:email.${kind}_submission.subject`, { lng, ...plainText });
    return {
      subject,
      previewText: subject,
      headerHtml: emailI18n.t(`backend:email.${kind}_submission.title`, { lng }),
      bodyHtml: emailI18n.t(`backend:email.${kind}_submission.text`, { lng }),
      endingHtml: endingFor(lng, 'reply'),
    };
  },
  component({ previewText, headerHtml, bodyHtml, endingHtml, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} endingHtml={endingHtml}>
        <EmailParagraph html={bodyHtml} />
      </EmailLayout>
    );
  },
  requestDetails: true,
  preview: { statics: { kind: 'contact' }, recipient: {} },
  previewVariants: {
    waitlist: { statics: { kind: 'waitlist' }, recipient: {} },
    info: { statics: { kind: 'info' }, recipient: {} },
  },
});
