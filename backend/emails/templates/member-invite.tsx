// review:reviewed by:flipvanhaaren (2026-12-13, f10b7815)

import { hierarchy } from 'shared';
import { EmailButton, EmailGreeting, EmailLayout, EmailParagraph } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { type ChannelEmailStatic, endingFor, organizationScope, replyToSenderText, senderHtml } from '../shared-texts';
import { defineEmailTemplate, type EmailRecipient, plainParam } from '../types';

interface MemberInviteRecipient extends EmailRecipient {
  name: string;
  memberInviteLink: string;
}

const previewStatics: ChannelEmailStatic = {
  senderName: 'John Doe',
  senderEmail: 'john.doe@acme.example',
  entityName: 'Acme',
  role: hierarchy.getLeastPrivilegedRole('organization'),
};
const previewRecipient = { name: 'Emily', memberInviteLink: 'https://example.com/invite' };

/** For existing users; new users get member-invite-with-token. */
export const memberInviteEmail = defineEmailTemplate<ChannelEmailStatic, MemberInviteRecipient>()({
  name: 'member-invite',
  translate(lng, { senderName, senderEmail, entityName, organizationName, role }, param = plainParam) {
    const scope = organizationScope(organizationName);
    return {
      subject: emailI18n.t(`backend:email.member_invite.subject${scope}`, { lng, senderName, entityName, organizationName, ...plainText }),
      previewText: emailI18n.t('backend:email.member_invite.preview', { lng, entityName, ...plainText }),
      headerHtml: emailI18n.t('backend:email.member_invite.title', { lng, entityName }),
      hiText: emailI18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      // `senderHtml` already escaped the name and address; the translation inserts `sender` unescaped.
      bodyHtml: emailI18n.t(`backend:email.member_invite.text${scope}`, {
        lng,
        entityName,
        organizationName,
        sender: senderHtml(lng, senderName, senderEmail),
        role: emailI18n.t(`c:${role}`, { lng }),
      }),
      buttonText: emailI18n.t('c:accept', { lng }),
      endingHtml: `${endingFor(lng, 'invitation')} ${replyToSenderText(lng, { senderName, senderEmail })}`,
      senderName,
    };
  },
  component({ previewText, headerHtml, hiText, bodyHtml, buttonText, endingHtml, senderName, memberInviteLink, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} avatarName={senderName} headerHtml={headerHtml} endingHtml={endingHtml}>
        <EmailGreeting>{hiText}</EmailGreeting>
        <EmailParagraph html={bodyHtml} />
        <EmailButton href={memberInviteLink}>{buttonText}</EmailButton>
      </EmailLayout>
    );
  },
  preview: { statics: previewStatics, recipient: previewRecipient },
  previewVariants: {
    'in-organization': { statics: { ...previewStatics, entityName: 'Website', organizationName: 'Acme' }, recipient: previewRecipient },
  },
});
