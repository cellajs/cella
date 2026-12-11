// review status:unreviewed

import { html } from 'hono/html';
import type { RequestContext } from '#/core/context';
import { protocolPage, refusalPage } from '#/lib/protocol-page';

const submitScript = 'document.forms[0].submit();';

/** The app's own pages frame a launch page: the frame host shares the issuer's origin. */
const launchFrameAncestors = "'self'";

/** A page that posts `fields` to `action` on load; the post and any redirect after it go to `formOrigins` alone. */
export const autoPostPage = (
  ctx: RequestContext,
  { action, fields, formOrigins }: { action: string; fields: Record<string, string>; formOrigins: string[] },
) => {
  const body = html`<form method="post" action="${action}">
      ${Object.entries(fields).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`)}
    </form>`;
  return protocolPage(ctx, { body, script: submitScript, frameAncestors: launchFrameAncestors, formAction: formOrigins.join(' ') });
};

/** Shows a refused launch's error title and text in the frame, for a refusal no address of the LTI tool may receive. */
export const launchRefusalPage = (ctx: RequestContext, err: unknown) => refusalPage(ctx, err, launchFrameAncestors);
