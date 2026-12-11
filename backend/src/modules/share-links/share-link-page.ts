// review status:unreviewed

import { html, raw } from 'hono/html';
import { appConfig } from 'shared';
import type { ShareUnfurl } from '#/modules/entities/visitor-view';

/** A JavaScript string literal of `value` that cannot close a script element: `<` is escaped. */
const scriptString = (value: string) => JSON.stringify(value).replaceAll('<', '\\u003c');

/**
 * A share link's page: an unfurl for chats and a script that sends a browser to the share's app page.
 * Neither this page nor the app page it opens sends the code on as a `Referer`, and no search engine indexes this page.
 * @param link - The share link itself, the page's canonical address.
 */
export const sharedRowPage = ({ title, description, image = '/thumbnail.jpg' }: ShareUnfurl, link: string, redirectUrl: string) => html`
  <!DOCTYPE html>
  <html lang="${appConfig.defaultLanguageCode}">
    <head>
      <meta charset="utf-8" />
      <meta name="referrer" content="no-referrer" />
      <meta name="robots" content="noindex,nofollow" />
      <title>${title}</title>

      <meta property="og:title" content="${title}" />
      <meta property="og:description" content="${description}" />
      <meta property="og:image" content="${appConfig.frontendUrl}${image}" />
      <meta property="og:url" content="${link}" />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="${appConfig.name}" />
      <meta property="og:locale" content="en_US" />
    </head>

    <script>
      window.location.replace(${raw(scriptString(redirectUrl))});
    </script>
  </html>
`;

/** The one page every refused share link answers: an unknown code, an ended share or a row a visitor may not read. */
export const shareNotFoundPage = html`
  <!DOCTYPE html>
  <html lang="${appConfig.defaultLanguageCode}">
    <head>
      <meta charset="utf-8" />
      <meta name="referrer" content="no-referrer" />
      <meta name="robots" content="noindex,nofollow" />
      <title>${appConfig.name}</title>
    </head>

    <script>
      window.location.replace(${raw(scriptString(`${appConfig.frontendUrl}/error?error=not_found&severity=warn`))});
    </script>
  </html>
`;
