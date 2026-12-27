// review:reviewed by:flipvanhaaren (2026-12-13, 0c5e8afd)

import { hierarchy } from 'shared';
import { EmailButton, EmailGreeting, EmailLayout, EmailParagraph } from '../components';
import { emailI18n, plainText } from '../email-i18n';
import { type ChannelEmailStatic, organizationScope, replyToSenderText, senderHtml } from '../shared-texts';
import { defineEmailTemplate, type EmailRecipient, plainParam } from '../types';

interface MemberAddedRecipient extends EmailRecipient {
  name: string;
  entityLink: string;
}

const previewStatics: ChannelEmailStatic = {
  senderName: 'John Doe',
  senderEmail: 'john.doe@acme.example',
  entityName: 'Acme',
  role: hierarchy.getLeastPrivilegedRole('organization'),
};
const previewRecipient = { name: 'Emily', entityLink: 'https://example.com/acme' };

export const memberAddedEmail = defineEmailTemplate<ChannelEmailStatic, MemberAddedRecipient>()({
  name: 'member-added',
  translate(lng, { senderName, senderEmail, entityName, organizationName, role }, param = plainParam) {
    const scope = organizationScope(organizationName);
    return {
      subject: emailI18n.t(`backend:email.member_added.subject${scope}`, { lng, senderName, entityName, organizationName, ...plainText }),
      previewText: emailI18n.t('backend:email.member_added.preview', { lng, entityName, ...plainText }),
      headerHtml: emailI18n.t('backend:email.member_added.title', { lng, entityName }),
      hiText: emailI18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      bodyHtml: emailI18n.t(`backend:email.member_added.text${scope}`, {
        lng,
        entityName,
        organizationName,
        sender: senderHtml(lng, senderName, senderEmail),
        role: emailI18n.t(`c:${role}`, { lng }),
      }),
      buttonText: emailI18n.t('c:view', { lng }),
      endingHtml: replyToSenderText(lng, { senderName, senderEmail }),
      senderName,
    };
  },
  component({ previewText, headerHtml, hiText, bodyHtml, buttonText, endingHtml, senderName, entityLink, frame }) {
    return (
      <EmailLayout frame={frame} previewText={previewText} avatarName={senderName} headerHtml={headerHtml} endingHtml={endingHtml}>
        <EmailGreeting>{hiText}</EmailGreeting>
        <EmailParagraph html={bodyHtml} />
        <EmailButton href={entityLink}>{buttonText}</EmailButton>
      </EmailLayout>
    );
  },
  preview: { statics: previewStatics, recipient: previewRecipient },
  previewVariants: {
    'in-organization': { statics: { ...previewStatics, entityName: 'Website', organizationName: 'Acme' }, recipient: previewRecipient },
  },
});
