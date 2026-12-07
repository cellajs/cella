import { z } from '@hono/zod-openapi';
import { channelCodeLength, productLinkKeyPattern, shareCodeLength } from 'shared/share-link';
import { createXRoutes, xRoute } from '#/core/x-routes';
import { publicGuard } from '#/middlewares/guard';
import { shareLinkLimiter } from '#/middlewares/rate-limiter/limiters';

// A channel's code, or a row's share code
const codeSchema = z
  .string()
  .max(shareCodeLength)
  .regex(new RegExp(`^[0-9](?:[a-z0-9]{${channelCodeLength - 1}}|[a-z0-9]{${shareCodeLength - 1}})$`));
// A letter and a number up to the int column's ten digits
const keySchema = z
  .string()
  .max(11)
  .regex(new RegExp(`^${productLinkKeyPattern}$`));

const notFoundResponse = {
  description:
    "Link refused\n\nA channel code that names nothing redirects to the app's error page. A share code that opens nothing answers one page, the same bytes whatever the reason, which sends a browser there.",
};

export const linkRoutes = createXRoutes(['links', 'cella'], {
  previewChannelLink: xRoute({
    method: 'get',
    path: '/{code}',
    xGuard: [publicGuard],
    xRateLimiter: [shareLinkLimiter],
    summary: 'Preview channel link',
    description:
      'Serves the link preview of the channel a 7-character code names and sends a browser on to it: the target of its share link. A 12-character code is a share: the preview of the one row that holds it, from its visitor view, which sends a browser on to the app page of the share.',
    request: { params: z.object({ code: codeSchema }) },
    responses: { 200: { description: 'Success' }, 404: notFoundResponse },
  }),
  previewProductLink: xRoute({
    method: 'get',
    path: '/{code}/{key}',
    xGuard: [publicGuard],
    xRateLimiter: [shareLinkLimiter],
    summary: 'Preview product link',
    description:
      'Serves the link preview of a product named by its number in the channel a 7-character code names, such as `t42`, and sends a browser on to it. After a 12-character share code the key is a label: it must name the shared row, and it opens nothing.',
    request: { params: z.object({ code: codeSchema, key: keySchema }) },
    responses: { 200: { description: 'Success' }, 404: notFoundResponse },
  }),
});
