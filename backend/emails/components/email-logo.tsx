import type { JSX } from 'react';
import { appConfig } from 'shared';
import { Img } from './primitives';

// Mail clients never recolor an image. The file carries a tile in the page's color: the logo blends into the page and
// stays legible on any background.
const logoUrl = `${appConfig.productionUrl}/static/common/logo/logo-email.png`;

/** The app's logo, linked to its about page. The alt text stays visible when the client blocks images. */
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
