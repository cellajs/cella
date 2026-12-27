// review:unreviewed

import { SubjectEmail, type SubjectEmailRecipient } from '#/modules/notification/emails/subject-email';
import { emailI18n, plainText } from '../../../../emails/email-i18n';
import { defineEmailTemplate, plainParam } from '../../../../emails/types';

interface CommentStatic {
  /** Empty string when the actor is gone. */
  actorName: string;
  channelName: string;
  /** A `reply` notification, else a `comment`. */
  reply: boolean;
}

/** Instant comment or reply email; off unless `has.commentEmails` is set and the recipient turns comment emails on. */
export const commentEmail = defineEmailTemplate<CommentStatic, SubjectEmailRecipient>()({
  name: 'comment',
  translate(lng, { actorName, channelName, reply }, param = plainParam) {
    const key = reply ? 'reply' : 'comment';
    return {
      subject: emailI18n.t(`c:email.${key}.subject`, { lng, actorName, channelName, ...plainText }),
      hiText: emailI18n.t('backend:email.hi', { lng, name: param('name'), ...plainText }),
      previewText: param('subjectName'),
      headerHtml: emailI18n.t(`c:email.${key}.title`, { lng, actorName }),
      inText: emailI18n.t('c:email.mention.in', { lng, channelName, ...plainText }),
      buttonText: emailI18n.t('c:email.mention.button', { lng }),
      unsubscribeText: emailI18n.t('c:email.unsubscribe_comments', { lng }),
    };
  },
  component(props) {
    return <SubjectEmail {...props} />;
  },
  listUnsubscribe: 'unsubscribeLink',
  preview: {
    statics: { actorName: 'John', channelName: 'Design 101', reply: false },
    recipient: {
      name: 'Emily',
      subjectName: 'Roadmap review',
      excerpt: 'I added the dates we discussed.',
      link: 'https://example.com/acme',
      unsubscribeLink: 'https://example.com/unsubscribe',
    },
  },
});
