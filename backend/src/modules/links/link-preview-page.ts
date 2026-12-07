import { html, raw } from 'hono/html';
import { appConfig } from 'shared';
import type { LinkPreview } from '#/lib/module';
import type { ShareUnfurl } from '#/modules/entities/visitor-view';

/** A JavaScript string literal of `value` that ends no script element: `<` goes in as its escape. */
const scriptString = (value: string) => JSON.stringify(value).replaceAll('<', '\\u003c');

/** The page a share link answers with: Open Graph tags for a chat's unfurl, and a script that sends a browser on into the app. */
export const linkPreviewPage = ({ title, ogTitle, description, redirectUrl, image = '/thumbnail.jpg', indexable }: LinkPreview) => html`
  <!DOCTYPE html>
  <html lang="${appConfig.defaultLanguageCode}">
    <head>
      <meta charset="utf-8" />
      <title>${title}</title>

      <meta property="og:title" content="${ogTitle}" />
      <meta property="og:description" content="${description}" />
      <meta property="og:image" content="${appConfig.frontendUrl}${image}" />
      <meta property="og:url" content="${raw(redirectUrl)}" />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="${appConfig.name}" />
      <meta property="og:locale" content="en_US" />

      <meta name="robots" content="${indexable ? 'index,follow' : 'noindex,nofollow'}" />
    </head>

    <script>
      ${raw(`window.location.href = "${redirectUrl}";`)}
    </script>
  </html>
`;

/**
 * The page a share link answers with: Open Graph tags from the row's visitor view for a chat's unfurl, and a script
 * that sends a browser on to the app page of the share. Neither the page nor where it leads sends the code on as a
 * `Referer`, and no search engine keeps it.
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

/**
 * The one answer of a share link that opens nothing, whatever the reason: the same bytes for a code that never
 * existed, an ended share and a row a visitor may not read. It sends a browser on to the app's error page.
 */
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
