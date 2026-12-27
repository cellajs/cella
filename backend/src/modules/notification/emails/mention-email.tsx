// review:unreviewed

import { SubjectEmail, type SubjectEmailRecipient } from '#/modules/notification/emails/subject-email';
import { emailI18n, plainText } from '../../../../emails/email-i18n';
import { defineEmailTemplate, plainParam } from '../../../../emails/types';

interface MentionStatic {
  /** Empty string when the actor is gone; the copy falls back to a generic name. */
  actorName: string;
  channelName: string;
}

/** Instant email for a direct mention, the one activity email on by default: a mention addresses the recipient. */
export const mentionEmail = defineEmailTemplate<MentionStatic, SubjectEmailRecipient>()({
  name: 'mention',
  translate(lng, { actorName, channelName }, param = plainParam) {
    return {
      subject: emailI18n.t('c:email.mention.subject', { lng, actorName, channelName, ...plainText }),
      hiText: emailI18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      previewText: param('subjectName'),
      headerHtml: emailI18n.t('c:email.mention.title', { lng, actorName }),
      inText: emailI18n.t('c:email.mention.in', { lng, channelName, ...plainText }),
      buttonText: emailI18n.t('c:email.mention.button', { lng }),
      unsubscribeText: emailI18n.t('c:email.unsubscribe_mentions', { lng }),
    };
  },
  component(props) {
    return <SubjectEmail {...props} />;
  },
  listUnsubscribe: 'unsubscribeLink',
  preview: {
    statics: { actorName: 'John', channelName: 'Design 101' },
    recipient: {
      name: 'Emily',
      subjectName: 'Roadmap review',
      excerpt: 'Could you take a look at this before Friday?',
      link: 'https://example.com/acme',
      unsubscribeLink: 'https://example.com/unsubscribe',
    },
  },
});
