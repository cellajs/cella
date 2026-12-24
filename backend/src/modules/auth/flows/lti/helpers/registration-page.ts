// review:unreviewed

import { html } from 'hono/html';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { RequestContext } from '#/core/context';
import { i18n } from '#/lib/i18n';
import { anyFrameAncestor, protocolPage, rejectionOf } from '#/lib/protocol-page';

/** Tells the platform the registration ended, framed or in a window it opened (LTI Dynamic Registration 1.0, 3.7). */
const closeScript =
  "const message = { subject: 'org.imsglobal.lti.close' }; window.parent.postMessage(message, '*'); if (window.opener) window.opener.postMessage(message, '*');";

/** Sends the close message on click so the user can read the error first. */
const closeOnClickScript = `document.getElementById('close').addEventListener('click', () => { ${closeScript} });`;

/** Any origin may frame the page, which holds no session; `unsafe-none` lets an opener receive the close message. */
const registrationEndPage = (ctx: RequestContext, body: ReturnType<typeof html>, script: string, status: ContentfulStatusCode) => {
  ctx.header('Cross-Origin-Opener-Policy', 'unsafe-none');
  return protocolPage(ctx, { body, script, frameAncestors: anyFrameAncestor, status });
};

/** A registration that went through: one line of text, and the close message on load. */
export const registeredPage = (ctx: RequestContext) => registrationEndPage(ctx, html`<p>${i18n.t('backend:lti.registered')}</p>`, closeScript, 200);

/** Error page for a rejected registration, showing the reason and a button that sends the close message. */
export const registrationRejectionPage = (ctx: RequestContext, err: unknown) => {
  const { title, text, status } = rejectionOf(ctx, err);
  const body = html`<h1>${title}</h1>
    <p>${text}</p>
    <button type="button" id="close">${i18n.t('c:close')}</button>`;
  return registrationEndPage(ctx, body, closeOnClickScript, status);
};
