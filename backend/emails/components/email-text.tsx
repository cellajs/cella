// review:flipvanhaaren status:reviewed (2026-12-13, 00ded73c)

import { smallTextStyle, textStyle } from '../styles';
import { SafeHtml } from './safe-html';

/** A paragraph in the email's typography. */
export const EmailText = ({ style, ...props }: React.ComponentProps<'p'>) => <p {...props} style={{ ...textStyle, margin: '0.5rem 0', ...style }} />;

/** The "Hi <name>," line that opens a message. */
export const EmailGreeting = ({ children }: { children: string }) => <EmailText style={{ marginBottom: '4px' }}>{children}</EmailText>;

/** A paragraph of HTML, reduced to the inline policy's tags. */
export const EmailParagraph = ({ html }: { html: string }) => (
  <EmailText>
    <SafeHtml html={html} policy="inline" />
  </EmailText>
);

/** Centered fine print under the action, such as when its link expires. */
export const EmailNote = ({ children }: { children: string }) => (
  <EmailText style={{ ...smallTextStyle, textAlign: 'center', margin: '0.5rem 0 0 0' }}>{children}</EmailText>
);
