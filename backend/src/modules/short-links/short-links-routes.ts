// review:unreviewed

import { z } from '@hono/zod-openapi';
import { linkCodeLength, linkCodePattern, linkLabelPattern } from 'shared/short-link';
import { createXRoutes, errors, json, xRoute } from '#/core/x-routes';
import { publicGuard, userGuard } from '#/middlewares/guard';
import { channelEntityTypeSchema, productEntityTypeSchema, validIdSchema } from '#/schemas';

// A shorter code passes and names no row; a longer one fails validation
const linkCodeSchema = z.string().max(linkCodeLength).toLowerCase().regex(linkCodePattern);
// A letter and a number up to the int column's ten digits
const labelSchema = z
  .string()
  .max(11)
  .toLowerCase()
  .regex(new RegExp(`^${linkLabelPattern}$`));

const linkPage = `Answers the page of a ${linkCodeLength}-character link code. For a row that is shared, it is the unfurl of the row's visitor view, which sends a browser on to the app page of the share. Every other code answers one page, which sends a browser on to the app page that opens the row for a signed-in reader of it: a code no row holds and a row that is not shared read alike.`;

export const shortLinkRoutes = createXRoutes(['short-links', 'cella'], {
  locateLink: xRoute({
    method: 'get',
    path: '/{code}/~locate',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Locate link',
    description: `Answers where the product row of a ${linkCodeLength}-character link code sits, which is what the app needs to open the row's page. A caller who may not read the row gets the 404 of a code no row holds, also where the row is shared.`,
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
  openShortLink: xRoute({
    method: 'get',
    path: '/{code}',
    xGuard: [publicGuard],
    summary: 'Open short link',
    description: `${linkPage} Capitals in the code count as lowercase.`,
    request: { params: z.object({ code: linkCodeSchema }) },
    responses: { 200: { description: 'Success' } },
  }),
  openLabeledShortLink: xRoute({
    method: 'get',
    path: '/{code}/{label}',
    xGuard: [publicGuard],
    summary: 'Open labeled short link',
    description:
      "Answers as `/{code}` does, whatever the label says. The label is the row's type letter and number such as `a7`, which tells a person what the link names: it opens nothing, and a label that names another row refuses nothing.",
    request: { params: z.object({ code: linkCodeSchema, label: labelSchema }) },
    responses: { 200: { description: 'Success' } },
  }),
});
