import type { JSX } from 'react';
import { appConfig } from 'shared';
import { Section } from './primitives';

const { panel, text, border } = appConfig.theme.email;

export const EmailBody = ({ children }: { children: React.ReactNode }): JSX.Element => (
  <Section
    style={{
      margin: '0 auto 40px',
      maxWidth: '600px',
      width: '100%',
      fontSize: '0.875rem',
      lineHeight: '1.3rem',
      color: text,
    }}
  >
    <div
      className="email-panel"
      style={{
        backgroundColor: panel,
        color: text,
        borderRadius: '.75rem',
        borderStyle: 'solid',
        borderWidth: '4px',
        borderColor: border,
        padding: '1.5rem',
      }}
    >
      {children}
    </div>
  </Section>
);
