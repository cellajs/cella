// review:flipvanhaaren status:reviewed (2026-12-13, b450f0b3)

import type React from 'react';
import { appConfig } from 'shared';

export const textStyle: React.CSSProperties = { fontSize: '0.875rem', lineHeight: '1.3rem' };
export const smallTextStyle: React.CSSProperties = { fontSize: '0.75rem', lineHeight: '1.125rem' };

const { muted, page, border } = appConfig.theme.email;

/** Email is light-only: a client that recolors it for dark mode works from the light colors. */
export const headStyles = `
  :root { color-scheme: light; }
  .email-muted a { color: ${muted}; }
`;

/** The newsletter's BlockNote HTML, spaced like the editor; the line height is unitless so headings scale it. */
export const newsletterContentStyles = `
  .bn-email-content { line-height: 1.5; }
  .bn-email-content p { margin: 0.25rem 0; }
  .bn-email-content h1, .bn-email-content h2, .bn-email-content h3 { margin: 0.75rem 0 0.5rem; }
  .bn-email-content a { color: inherit; }
  .bn-email-content ul, .bn-email-content ol { padding-left: 1.5rem; margin: 0.25rem 0; }
  .bn-email-content code { font-size: 0.85em; background: ${page}; border-radius: 0.25rem; padding: 0.15rem 0.3rem; }
  .bn-email-content pre { background: ${page}; border: 1px solid ${border}; border-radius: 0.5rem; padding: 1rem; white-space: pre-wrap; }
  .bn-email-content pre code { padding: 0; }
  .bn-email-content table { border-collapse: collapse; width: 100%; }
  .bn-email-content td, .bn-email-content th { padding: 4px 8px; border: 1px solid ${border}; }
  .bn-email-content img { max-width: 100%; height: auto; }
`;
