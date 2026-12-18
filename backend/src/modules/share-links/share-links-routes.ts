// review:unreviewed

import { z } from '@hono/zod-openapi';
import { linkCodeLength, shareCodeLength, shareCodePattern, shareLabelPattern } from 'shared/share-link';
import { createXRoutes, errors, json, xRoute } from '#/core/x-routes';
import { publicGuard, userGuard } from '#/middlewares/guard';
import { shareLinkLimiter } from '#/middlewares/rate-limiter/limiters';
import { channelEntityTypeSchema, productEntityTypeSchema, validIdSchema } from '#/schemas';

// A code of neither length passes and answers the share refusal; a longer one fails validation
const codeSchema = z.string().max(shareCodeLength).toLowerCase().regex(shareCodePattern);
const linkCodeSchema = z.string().max(linkCodeLength).toLowerCase().regex(shareCodePattern);
// A letter and a number up to the int column's ten digits
const labelSchema = z
  .string()
  .max(11)
  .toLowerCase()
  .regex(new RegExp(`^${shareLabelPattern}$`));

const notFoundResponse = {
  description:
    "Link refused\n\nA share code that opens nothing answers one page, the same bytes whatever the reason, which sends a browser on to the app's error page.",
};

const codeLengths = `A ${shareCodeLength}-character code is a share code: the route serves the unfurl of the one row shared under it, from its visitor view, which sends a browser on to the app page of the share. A ${linkCodeLength}-character code is a link code: the route reads no row and answers one page for every such code, which sends a browser on to the app page that opens the row for a signed-in reader of it.`;

export const shareLinkRoutes = createXRoutes(['share-links', 'cella'], {
  locateLink: xRoute({
    method: 'get',
    path: '/{code}/~locate',
    xGuard: [userGuard],
    xAnonymous: true,
    xRateLimiter: [shareLinkLimiter],
    summary: 'Locate link',
    description: `Answers where the product row of a ${linkCodeLength}-character link code sits, which is what the app needs to open the row's page. The code opens nothing: a caller who may not read the row gets the 404 of a code no row holds.`,
    request: { params: z.object({ code: linkCodeSchema }) },
    responses: {
      200: json(
        'Row location',
        z.object({
          tenantId: validIdSchema,
          organizationId: validIdSchema,
          channelType: channelEntityTypeSchema.describe("The type of the row's home channel: its deepest ancestor that is set"),
          channelId: validIdSchema,
          productType: productEntityTypeSchema,
          subjectId: validIdSchema.describe('The row the code names'),
          threadId: validIdSchema.describe('The row whose page shows the subject: the host of a bound row, else the subject itself'),
        }),
      ),
      ...errors(404),
    },
  }),
  openShareLink: xRoute({
    method: 'get',
    path: '/{code}',
    xGuard: [publicGuard],
    xRateLimiter: [shareLinkLimiter],
    summary: 'Open share link',
    description: `${codeLengths} Capitals in the code count as lowercase.`,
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
      "Answers as `/{code}` does, whatever the label says. The label is the row's type letter and number such as `a7`, there for a person who reads the link: it opens nothing, and a label that names another row refuses nothing.",
    request: { params: z.object({ code: codeSchema, label: labelSchema }) },
    responses: { 200: { description: 'Success' }, 404: notFoundResponse },
  }),
});
