// review:flipvanhaaren status:reviewed (2026-12-13, 615e6c45)

import type { requestKinds } from '#/modules/requests/requests-db';
import { EmailLayout, EmailParagraph } from '../components';
import { i18n, plainText } from '../i18n';
import { endingFor } from '../shared-texts';
import { defineEmailTemplate } from '../types';

export type RequestKind = (typeof requestKinds)[number];

interface RequestResponseStatic {
  kind: RequestKind;
}

/** Confirms a request; the email never repeats what was typed, since anyone can type any address into the form. */
export const requestResponseEmail = defineEmailTemplate<RequestResponseStatic>()({
  name: 'request-was-sent',
  translate(lng, { kind }) {
    const subject = i18n.t(`backend:email.${kind}_request.subject`, { lng, ...plainText });
    return {
      subject,
      previewText: subject,
      headerHtml: i18n.t(`backend:email.${kind}_request.title`, { lng }),
      bodyHtml: i18n.t(`backend:email.${kind}_request.text`, { lng }),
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
