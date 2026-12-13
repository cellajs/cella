// review:flipvanhaaren status:reviewed (2026-12-13, 4fa5cc4a)

import { appConfig } from 'shared';
import type { EmailFrame } from '../frame';
import { headStyles, smallTextStyle } from '../styles';
import { EmailAvatar } from './email-avatar';
import { EmailFooter } from './email-footer';
import { EmailHeader } from './email-header';
import { EmailLogo } from './email-logo';
import { EmailPanel } from './email-panel';
import { EmailRequestDetails } from './email-request-details';
import { EmailText } from './email-text';
import { Container, Head, Html, Link, Preview, Row } from './primitives';
import { SafeHtml } from './safe-html';

const { muted, border, page } = appConfig.theme.email;

export interface EmailLayoutProps {
  previewText: string;
  /** Translated HTML: the i18n instance escaped every interpolated value. */
  headerHtml?: string;
  /** Drawn as an initials avatar above the header. */
  avatarName?: string;
  /** Widens the column for long content. */
  wide?: boolean;
  headChildren?: React.ReactNode;
  /** Rendered as the last line of the body panel. */
  unsubscribe?: { label: string; href: string };
  /** Translated HTML under the body's divider, after any request details. */
  endingHtml?: string;
  frame: EmailFrame;
  children: React.ReactNode;
}

/** The layout every email shares: optional avatar and header, the body panel, logo and footer. */
export const EmailLayout = ({
  previewText,
  headerHtml,
  avatarName,
  wide,
  headChildren,
  unsubscribe,
  endingHtml,
  frame,
  children,
}: EmailLayoutProps) => (
  <Html lang={frame.lang}>
    <Head>
      <meta name="color-scheme" content="light" />
      <style>{headStyles}</style>
      {headChildren}
    </Head>
    <body style={{ backgroundColor: page, fontFamily: 'sans-serif', margin: 'auto', padding: '0 0.625rem' }}>
      <Preview>{previewText}</Preview>
      <Container style={{ maxWidth: wide ? '40rem' : '30rem', width: '100%', margin: '0 auto' }}>
        {avatarName && (
          <Row style={{ margin: '1.5rem 0 1rem' }}>
            <td align="center">
              <EmailAvatar name={avatarName} />
            </td>
          </Row>
        )}
        {headerHtml && <EmailHeader headerText={<SafeHtml html={headerHtml} policy="inline" as="div" />} />}
        <EmailPanel>
          {children}
          {(frame.requestDetails || endingHtml) && (
            <div style={{ marginTop: '1.5rem', paddingTop: '1rem', borderTop: `1px solid ${border}` }}>
              {frame.requestDetails && <EmailRequestDetails rows={frame.requestDetails} />}
              {endingHtml && (
                <EmailText className="email-muted" style={{ ...smallTextStyle, color: muted, margin: frame.requestDetails ? '0.5rem 0 0' : 0 }}>
                  <SafeHtml html={endingHtml} policy="inline" />
                </EmailText>
              )}
            </div>
          )}
          {unsubscribe && (
            <div style={{ textAlign: 'center', marginTop: '2rem' }}>
              <Link style={smallTextStyle} href={unsubscribe.href}>
                {unsubscribe.label}
              </Link>
            </div>
          )}
        </EmailPanel>
        <EmailLogo />
        <EmailFooter supportText={frame.supportText} sentTo={frame.sentTo} postalAddress={frame.postalAddress} />
      </Container>
    </body>
  </Html>
);
