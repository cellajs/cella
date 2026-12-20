// review:unreviewed

import { createHash } from 'node:crypto';
import { html, raw } from 'hono/html';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { appConfig } from 'shared';
import type { RequestContext } from '#/core/context';
import { resourceErrorTexts } from '#/core/error';
import { toClientError } from '#/lib/error';

/** Who may frame a page of text only: any HTTPS page, also plain HTTP in development and test. */
export const anyFrameAncestor = appConfig.mode === 'development' || appConfig.mode === 'test' ? 'https: http:' : 'https:';

// In a launch frame this style makes the page read as text of the surrounding app, not as a bare document.
const pageStyle =
  'body{font:14px/1.5 system-ui,sans-serif;margin:1.5rem}h1{font-size:1.125rem;font-weight:600;margin:0 0 .5rem}button{font:inherit;padding:.25rem .75rem}';
const pageStyleSrc = `'sha256-${createHash('sha256').update(pageStyle).digest('base64')}'`;

interface ProtocolPageOpts {
  body: ReturnType<typeof html>;
  /** The page's one inline script, admitted by its hash; none on a page of text. */
  script?: string;
  /** Who may frame the page: a `frame-ancestors` source list. */
  frameAncestors: string;
  /** Where the page's form may post, a redirect after the post included: a `form-action` source list. */
  formAction?: string;
  status?: ContentfulStatusCode;
}

/**
 * A page a protocol step answers a browser with, outside the frontend.
 * It is never stored. It sends no referrer: its address may hold a hint or a launch record.
 */
export const protocolPage = (ctx: RequestContext, { body, script, frameAncestors, formAction = "'none'", status = 200 }: ProtocolPageOpts) => {
  const scriptSrc = script ? `'sha256-${createHash('sha256').update(script).digest('base64')}'` : "'none'";
  ctx.header(
    'Content-Security-Policy',
    `default-src 'none'; script-src ${scriptSrc}; style-src ${pageStyleSrc}; base-uri 'none'; form-action ${formAction}; frame-ancestors ${frameAncestors}`,
  );
  ctx.header('Referrer-Policy', 'no-referrer');
  ctx.header('Cache-Control', 'no-store');
  return ctx.html(
    html`<!DOCTYPE html>
<html lang="${appConfig.defaultLanguageCode}">
  <head>
    <meta charset="utf-8" />
    <meta name="color-scheme" content="light dark" />
    <title>${appConfig.name}</title>
    <style>${raw(pageStyle)}</style>
  </head>
  <body>
    ${body}
    ${script ? html`<script>${raw(script)}</script>` : ''}
  </body>
</html>`,
    status,
  );
};

/** Title, text and status a page shows for a refused protocol step, naming the entity type as the frontend does. */
export const refusalOf = (ctx: RequestContext, err: unknown) => {
  const refusal = toClientError(err, { path: ctx.req.path, method: ctx.req.method }, { exposeServerMessage: false });
  const resourceTexts = resourceErrorTexts(refusal.type, refusal.entityType);
  return { title: resourceTexts?.title ?? refusal.title, text: resourceTexts?.text ?? refusal.detail, status: refusal.status };
};

/** A page with no script and no form that shows a refused protocol step's title and text. */
export const refusalPage = (ctx: RequestContext, err: unknown, frameAncestors: string) => {
  const { title, text, status } = refusalOf(ctx, err);
  return protocolPage(ctx, { body: html`<h1>${title}</h1><p>${text}</p>`, frameAncestors, status });
};
