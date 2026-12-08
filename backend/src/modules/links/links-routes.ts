import { z } from '@hono/zod-openapi';
import { productLinkKeyPattern, shareCodeLength, shareCodePattern } from 'shared/share-link';
import { createXRoutes, xRoute } from '#/core/x-routes';
import { publicGuard } from '#/middlewares/guard';
import { shareLinkLimiter } from '#/middlewares/rate-limiter/limiters';

// A row's share code; a code of any other length opens nothing and answers as a share refusal
const codeSchema = z.string().max(shareCodeLength).regex(shareCodePattern);
// A letter and a number up to the int column's ten digits
const keySchema = z
  .string()
  .max(11)
  .regex(new RegExp(`^${productLinkKeyPattern}$`));

const notFoundResponse = {
  description:
    "Link refused\n\nA code that opens nothing answers one page, the same bytes whatever the reason, which sends a browser on to the app's error page.",
};

export const linkRoutes = createXRoutes(['links', 'cella'], {
  previewShareLink: xRoute({
    method: 'get',
    path: '/{code}',
    xGuard: [publicGuard],
    xRateLimiter: [shareLinkLimiter],
    summary: 'Preview share link',
    description:
      'Serves the link preview of the one row that holds a 12-character share code, from its visitor view, which sends a browser on to the app page of the share.',
    request: { params: z.object({ code: codeSchema }) },
    responses: { 200: { description: 'Success' }, 404: notFoundResponse },
  }),
  previewLabeledShareLink: xRoute({
    method: 'get',
    path: '/{code}/{key}',
    xGuard: [publicGuard],
    xRateLimiter: [shareLinkLimiter],
    summary: 'Preview labeled share link',
    description:
      "Serves the link preview of a share as `/{code}` does. The key is a label, the row's type letter and number such as `a7`: it must name the shared row, and it opens nothing.",
    request: { params: z.object({ code: codeSchema, key: keySchema }) },
    responses: { 200: { description: 'Success' }, 404: notFoundResponse },
  }),
});
