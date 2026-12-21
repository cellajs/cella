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

const linkPage = `Returns the landing page for a ${linkCodeLength}-character short link code. Shared records return an unfurl page that redirects browsers to the public share view; unshared and unknown codes return identical redirect pages to the authenticated app view.`;

export const shortLinkRoutes = createXRoutes(['short-links', 'cella'], {
  locateLink: xRoute({
    method: 'get',
    path: '/{code}/~locate',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Locate link',
    description: `Returns the tenant, organization, channel, and entity location for a ${linkCodeLength}-character short link code. Returns 404 if the code does not exist or the caller lacks read access, even when the record is publicly shared.`,
    request: { params: z.object({ code: linkCodeSchema }) },
    responses: {
      200: json(
        'Link location',
        z.object({
          tenantId: validIdSchema,
          organizationId: validIdSchema,
          channelType: channelEntityTypeSchema.describe("Type of the record's home channel (deepest populated ancestor)"),
          channelId: validIdSchema,
          productType: productEntityTypeSchema,
          subjectId: validIdSchema.describe('ID of the record referenced by the code'),
          threadId: validIdSchema.describe('ID of the record whose page displays the subject (the subject itself)'),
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
    description: `${linkPage} Codes are case-insensitive.`,
    request: { params: z.object({ code: linkCodeSchema }) },
    responses: { 200: { description: 'Success' } },
  }),
  openLabeledShortLink: xRoute({
    method: 'get',
    path: '/{code}/{label}',
    xGuard: [publicGuard],
    summary: 'Open labeled short link',
    description:
      'Behaves identically to `/{code}` regardless of the label value. The label (such as `a7`) is a human-readable hint for the record type and number; it is not used for lookup and mismatched labels are never rejected.',
    request: { params: z.object({ code: linkCodeSchema, label: labelSchema }) },
    responses: { 200: { description: 'Success' } },
  }),
});
