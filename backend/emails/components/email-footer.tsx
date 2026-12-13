// review:flipvanhaaren status:reviewed (2026-12-13, 9f19727c)

import { appConfig } from 'shared';
import { smallTextStyle } from '../styles';
import { EmailText } from './email-text';
import { Link } from './primitives';

const { muted } = appConfig.theme.email;
const lineStyle: React.CSSProperties = { ...smallTextStyle, color: muted, textAlign: 'center', margin: '0 0 0.75rem' };
const linkStyle: React.CSSProperties = { color: muted, textDecoration: 'underline' };

/** "Sent to <address> by <app>" with the support link on one line, then the postal address. */
export const EmailFooter = ({ supportText, sentTo, postalAddress }: { supportText: string; sentTo?: string; postalAddress?: string }) => (
  <div style={{ marginTop: '2rem', maxWidth: '400px', padding: '0 1.5rem 2.5rem' }}>
    <EmailText className="email-muted" style={lineStyle}>
      {sentTo ?? appConfig.name}・
      <Link style={linkStyle} href={`mailto:${appConfig.supportEmail}`}>
        {supportText}
      </Link>
    </EmailText>
    {postalAddress && (
      <EmailText className="email-muted" style={{ ...lineStyle, margin: 0 }}>
        {postalAddress}
      </EmailText>
    )}
  </div>
);
