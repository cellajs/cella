// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { shareCodeLength, shareCodePattern, shareLabelPattern } from 'shared/share-link';
import { createXRoutes, xRoute } from '#/core/x-routes';
import { publicGuard } from '#/middlewares/guard';
import { shareLinkLimiter } from '#/middlewares/rate-limiter/limiters';

// A shorter code passes and answers the share refusal; a longer one fails validation
const codeSchema = z.string().max(shareCodeLength).toLowerCase().regex(shareCodePattern);
// A letter and a number up to the int column's ten digits
const labelSchema = z
  .string()
  .max(11)
  .toLowerCase()
  .regex(new RegExp(`^${shareLabelPattern}$`));

const notFoundResponse = {
  description:
    "Link refused\n\nA code that opens nothing answers one page, the same bytes whatever the reason, which sends a browser on to the app's error page.",
};

export const shareLinkRoutes = createXRoutes(['share-links', 'cella'], {
  openShareLink: xRoute({
    method: 'get',
    path: '/{code}',
    xGuard: [publicGuard],
    xRateLimiter: [shareLinkLimiter],
    summary: 'Open share link',
    description:
      'Serves the unfurl of the one row that holds a 12-character share code, from its visitor view, which sends a browser on to the app page of the share. Capitals in the code and the label read as lowercase.',
    request: { params: z.object({ code: codeSchema }) },
    responses: { 200: { description: 'Success' }, 404: notFoundResponse },
  }),
  openLabeledShareLink: xRoute({
    method: 'get',
    path: '/{code}/{label}',
    xGuard: [publicGuard],
    xRateLimiter: [shareLinkLimiter],
    summary: 'Open labeled share link',
    description:
      "Serves the unfurl of a share as `/{code}` does. The label is the row's type letter and number such as `a7`: it must name the shared row, and it opens nothing.",
    request: { params: z.object({ code: codeSchema, label: labelSchema }) },
    responses: { 200: { description: 'Success' }, 404: notFoundResponse },
  }),
});
