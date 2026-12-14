// review:reviewed by:flipvanhaaren (2026-12-13, f10b7815)

import { type EntityRole, hierarchy } from 'shared';
import { EmailButton, EmailGreeting, EmailLayout, EmailParagraph } from '../components';
import { i18n, plainText } from '../i18n';
import { endingFor, organizationScope, replyToSenderText, senderHtml } from '../shared-texts';
import { defineEmailTemplate, type EmailRecipient, plainParam } from '../types';

interface MemberInviteStatic {
  senderName: string;
  /** The inviter's address, which replies reach; shown beside the name. */
  senderEmail?: string;
  entityName: string;
  organizationName?: string;
  role: EntityRole;
}

interface MemberInviteRecipient extends EmailRecipient {
  name: string;
  memberInviteLink: string;
}

const previewStatics: MemberInviteStatic = {
  senderName: 'John Doe',
  senderEmail: 'john.doe@acme.example',
  entityName: 'Acme',
  role: hierarchy.getDefaultRole('organization'),
};
const previewRecipient = { name: 'Emily', memberInviteLink: 'https://example.com/invite' };

/** For existing users; new users get member-invite-with-token. */
export const memberInviteEmail = defineEmailTemplate<MemberInviteStatic, MemberInviteRecipient>()({
  name: 'member-invite',
  translate(lng, { senderName, senderEmail, entityName, organizationName, role }, param = plainParam) {
    const scope = organizationScope(organizationName);
    return {
      subject: i18n.t(`backend:email.member_invite.subject${scope}`, { lng, senderName, entityName, organizationName, ...plainText }),
      previewText: i18n.t('backend:email.member_invite.preview', { lng, entityName, ...plainText }),
      headerHtml: i18n.t('backend:email.member_invite.title', { lng, entityName }),
      hiText: i18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      // `senderHtml` already escaped the name and address; the translation inserts `sender` unescaped.
      bodyHtml: i18n.t(`backend:email.member_invite.text${scope}`, {
        lng,
        entityName,
        organizationName,
        sender: senderHtml(lng, senderName, senderEmail),
        role: i18n.t(`c:${role}`, { lng }),
      }),
      buttonText: i18n.t('c:accept', { lng }),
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
