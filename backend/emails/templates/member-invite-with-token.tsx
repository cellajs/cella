// review:reviewed by:flipvanhaaren (2026-12-13, c8fac677)

import { type EntityRole, hierarchy } from 'shared';
import { EmailButton, EmailLayout, EmailNote, EmailParagraph } from '../components';
import { i18n, plainText } from '../i18n';
import { endingFor, invitePreviewText, linkExpiresText, organizationScope, replyToSenderText, senderHtml } from '../shared-texts';
import { defineEmailTemplate, type EmailRecipient } from '../types';

interface MemberInviteWithTokenStatic {
  senderName: string;
  /** The inviter's address, which replies reach; shown beside the name. */
  senderEmail?: string;
  entityName: string;
  organizationName?: string;
  role: EntityRole;
}

interface MemberInviteWithTokenRecipient extends EmailRecipient {
  inviteLink: string;
}

const previewStatics: MemberInviteWithTokenStatic = {
  senderName: 'John Doe',
  senderEmail: 'john.doe@acme.example',
  entityName: 'Acme',
  role: hierarchy.getDefaultRole('organization'),
};
const previewRecipient = { inviteLink: 'https://example.com/invite' };

/** Invites an address without an account, by token and without a greeting; an account gets member-invite. */
export const memberInviteWithTokenEmail = defineEmailTemplate<MemberInviteWithTokenStatic, MemberInviteWithTokenRecipient>()({
  name: 'member-invite-with-token',
  translate(lng, { senderName, senderEmail, entityName, organizationName, role }) {
    const scope = organizationScope(organizationName);
    return {
      subject: i18n.t(`backend:email.member_invite.subject${scope}`, { lng, senderName, entityName, organizationName, ...plainText }),
      previewText: invitePreviewText(lng),
      headerHtml: i18n.t('backend:email.member_invite.title', { lng, entityName }),
      bodyHtml: i18n.t(`backend:email.member_invite.text${scope}`, {
        lng,
        entityName,
        organizationName,
        sender: senderHtml(lng, senderName, senderEmail),
        role: i18n.t(`c:${role}`, { lng }),
      }),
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
  preview: { statics: previewStatics, recipient: previewRecipient },
  previewVariants: {
    'in-organization': { statics: { ...previewStatics, entityName: 'Website', organizationName: 'Acme' }, recipient: previewRecipient },
  },
});
