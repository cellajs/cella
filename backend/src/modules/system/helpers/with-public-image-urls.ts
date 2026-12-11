// review status:unreviewed

import { appConfig } from 'shared';

/** Rewrites image keys in newsletter HTML to public CDN URLs; a `blob:` key stays as it is. */
export const withPublicImageUrls = (content: string): string =>
  content.replace(
    /src\s*=\s*(['"])(.*?)\1/gi,
    (_, quote: string, key: string) => `src=${quote}${key.startsWith('blob:') ? key : `${appConfig.s3.publicCDNUrl}/${key}`}${quote}`,
  );
