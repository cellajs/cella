// review:reviewed by:flipvanhaaren (2026-12-13, 599dd6bc)

import { EmailButton, EmailLayout, EmailNote, EmailParagraph } from '../components';
import { i18n, plainText } from '../i18n';
import { endingFor, invitePreviewText, linkExpiresText, replyToSenderText, senderHtml } from '../shared-texts';
import { defineEmailTemplate, type EmailRecipient } from '../types';

interface SystemInviteStatic {
  senderName: string;
  /** The inviter's address, which replies reach; shown beside the name. */
  senderEmail?: string;
}

interface SystemInviteRecipient extends EmailRecipient {
  inviteLink: string;
}

/** System-level invitation, for an address without an account: it greets no one. */
export const systemInviteEmail = defineEmailTemplate<SystemInviteStatic, SystemInviteRecipient>()({
  name: 'system-invite',
  translate(lng, { senderName, senderEmail }) {
    return {
      subject: i18n.t('backend:email.system_invite.subject', { lng, senderName, ...plainText }),
      previewText: invitePreviewText(lng),
      headerHtml: i18n.t('backend:email.system_invite.title', { lng }),
      bodyHtml: i18n.t('backend:email.system_invite.text', { lng, sender: senderHtml(lng, senderName, senderEmail) }),
      expiresText: linkExpiresText(lng, 'invitation'),
      buttonText: i18n.t('c:join', { lng }),
      endingHtml: `${endingFor(lng, 'invitation')} ${replyToSenderText(lng, { senderName, senderEmail })}`,
      senderName,
    };
  },
  component({ previewText, headerHtml, bodyHtml, expiresText, buttonText, endingHtml, senderName, inviteLink, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} avatarName={senderName} headerHtml={headerHtml} endingHtml={endingHtml}>
        <EmailParagraph html={bodyHtml} />
        <EmailButton href={inviteLink}>{buttonText}</EmailButton>
        <EmailNote>{expiresText}</EmailNote>
      </EmailLayout>
    );
  },
  preview: {
    statics: { senderName: 'John Doe', senderEmail: 'john.doe@acme.example' },
    recipient: { inviteLink: 'https://example.com/invite' },
  },
});
