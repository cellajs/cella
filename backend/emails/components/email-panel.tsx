// review:flipvanhaaren status:reviewed (2026-12-13, d085e916)

import type { JSX } from 'react';
import { appConfig } from 'shared';
import { textStyle } from '../styles';
import { Section } from './primitives';

const { panel, text, border } = appConfig.theme.email;

/** The bordered panel that holds the message. */
export const EmailPanel = ({ children }: { children: React.ReactNode }): JSX.Element => (
  <Section
    style={{
      margin: '0 auto 40px',
      maxWidth: '600px',
      width: '100%',
      ...textStyle,
    }}
  >
    <div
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
