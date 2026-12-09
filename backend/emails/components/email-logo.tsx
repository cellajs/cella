import type { JSX } from 'react';
import { appConfig } from 'shared';
import { Img } from './primitives';

// Email clients never recolor an image: the file carries a tile in the page's color to stay legible on any background.
const logoUrl = `${appConfig.productionUrl}/static/common/logo/logo-email.png`;

/** The app's logo, linked to its about page. */
export const EmailLogo = ({ style }: { style?: React.CSSProperties }): JSX.Element => (
  <a
    href={`${appConfig.frontendUrl}${appConfig.aboutUrl}`}
    target="_blank"
    rel="noreferrer"
    style={{ display: 'inline-block', marginTop: '2rem', textDecoration: 'none', ...style }}
  >
    <Img
      src={logoUrl}
      alt={appConfig.name}
      width="136"
      height="52"
      style={{ display: 'block', outline: 'none', border: 'none', textDecoration: 'none' }}
    />
  </a>
);
