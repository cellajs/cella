// review:flipvanhaaren status:reviewed (2026-12-13, 09db45c9)

import type { JSX } from 'react';
import { appConfig } from 'shared';

// Email clients never recolor an image: the file carries a tile in the page's color to stay legible on any background.
const logoUrl = `${appConfig.productionUrl}/static/common/logo/logo-email.png`;

/** The app's logo, linked to its about page. */
export const EmailLogo = (): JSX.Element => (
  <a
    href={`${appConfig.frontendUrl}${appConfig.aboutUrl}`}
    target="_blank"
    rel="noreferrer"
    style={{ display: 'inline-block', marginTop: '2rem', textDecoration: 'none' }}
  >
    <img
      alt={appConfig.name}
      src={logoUrl}
      width="136"
      height="52"
      style={{ border: 'none', display: 'block', outline: 'none', textDecoration: 'none' }}
    />
  </a>
);
