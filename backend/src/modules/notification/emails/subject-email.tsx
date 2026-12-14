// review:unreviewed

import { EmailButton, EmailGreeting, EmailLayout, EmailText } from '../../../../emails/components';
import type { EmailFrame } from '../../../../emails/frame';
import type { EmailRecipient } from '../../../../emails/types';

/** Per-recipient props of an instant email about one subject. */
export interface SubjectEmailRecipient extends EmailRecipient {
  name: string;
  subjectName: string;
  excerpt: string;
  link: string;
  unsubscribeLink: string;
}

interface SubjectEmailProps extends Omit<SubjectEmailRecipient, keyof EmailRecipient> {
  frame: EmailFrame;
  previewText: string;
  hiText: string;
  headerHtml: string;
  inText: string;
  buttonText: string;
  unsubscribeText: string;
}

/** The body every instant email shares. */
export const SubjectEmail = ({
  previewText,
  hiText,
  headerHtml,
  inText,
  buttonText,
  unsubscribeText,

  frame,
  subjectName,
  excerpt,
  link,
  unsubscribeLink,
}: SubjectEmailProps) => (
  <EmailLayout frame={frame} previewText={previewText} headerHtml={headerHtml} unsubscribe={{ label: unsubscribeText, href: unsubscribeLink }}>
    <EmailGreeting>{hiText}</EmailGreeting>
    <EmailText>{inText}</EmailText>
    <EmailText>
      <strong>{subjectName}</strong>
    </EmailText>
    <EmailText>{excerpt}</EmailText>
    <EmailButton href={link}>{buttonText}</EmailButton>
  </EmailLayout>
);
