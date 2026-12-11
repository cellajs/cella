// review status:unreviewed

import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { linkCardsLimiter, pointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockImageAsset, mockLinkCardBody, mockLinkCardResponse } from '#/modules/link-cards/link-cards-mocks';
import { imageAssetSchema, linkCardBodySchema, linkCardSchema, linkImageBodySchema } from '#/modules/link-cards/link-cards-schema';
import { tenantOrgParamSchema } from '#/schemas';

/** Each request may fetch a page and two images from another site: it costs five points. */
const linkCardPointsLimiter = pointsLimiter(5);

export const linkCardRoutes = createXRoutes(['link-cards', 'cella'], {
  resolveLinkCard: xRoute({
    method: 'post',
    path: '/~resolve',
    xEnabledBy: { feature: 'linkCards' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [linkCardPointsLimiter, linkCardsLimiter],
    summary: 'Resolve a link card',
    description:
      "Reads the head of the page a member pasted and answers a card: its title, description, publisher and type, with copies of its preview image and icon in the app's public bucket. The page is fetched once from the API, under size, time and redirect limits and never on a private network; the tenant's card is cached for an hour and a failure for five minutes. A link without a card answers `link_card_unavailable` with a `reason`, and the editor keeps the plain link.",
    request: { params: tenantOrgParamSchema, body: jsonBody(linkCardBodySchema, mockLinkCardBody()) },
    responses: { 200: json('Link card', linkCardSchema, mockLinkCardResponse()) },
  }),
  importLinkImage: xRoute({
    method: 'post',
    path: '/~import-image',
    xEnabledBy: { feature: 'linkCards' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [linkCardPointsLimiter, linkCardsLimiter],
    summary: 'Import an image',
    description:
      "Copies an image from another site into the organization's folder of the app's public bucket, which goes with the organization, and answers its asset URL, which a media block may reference. The image's bytes decide its format: a JPEG, PNG, GIF or WebP of at most 2 MB is stored, anything else answers `link_card_unavailable` with a `reason`.",
    request: { params: tenantOrgParamSchema, body: jsonBody(linkImageBodySchema, { url: 'https://example.org/photo.jpg' }) },
    responses: { 200: json('Image asset', imageAssetSchema, mockImageAsset()) },
  }),
});
