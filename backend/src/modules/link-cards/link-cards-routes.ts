// review:unreviewed

import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { linkCardsLimiter, pointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockImageAsset, mockLinkCardBody, mockLinkCardResponse } from '#/modules/link-cards/link-cards-mocks';
import { imageAssetSchema, linkCardBodySchema, linkCardSchema, linkImageBodySchema } from '#/modules/link-cards/link-cards-schema';
import { organizationParamSchema } from '#/schemas';

/** Each request may fetch a page and two images from another site: it costs five points. */
const linkCardPointsLimiter = pointsLimiter(5);

export const linkCardRoutes = createXRoutes(['link-cards', 'cella'], {
  resolveLinkCard: xRoute({
    method: 'post',
    path: '/~resolve',
    xEnabledBy: { feature: 'linkCards' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [linkCardPointsLimiter, linkCardsLimiter],
    summary: 'Resolve link card',
    description:
      'Fetches page metadata for a URL (under size, timeout, redirect, and public-network limits) and returns a link card with title, description, publisher, type, and public-bucket copies of its preview image and icon. Results are cached per tenant for 1 hour and failures for 5 minutes. Returns `link_card_unavailable` with a `reason` when no card can be resolved.',
    request: { params: organizationParamSchema, body: jsonBody(linkCardBodySchema, mockLinkCardBody()) },
    responses: { 200: json('Link card', linkCardSchema, mockLinkCardResponse()) },
  }),
  importLinkImage: xRoute({
    method: 'post',
    path: '/~import-image',
    xEnabledBy: { feature: 'linkCards' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [linkCardPointsLimiter, linkCardsLimiter],
    summary: 'Import image',
    description:
      "Copies a remote image into the organization's folder in the public bucket and returns its asset URL for use in media blocks. Sniffs image bytes to allow JPEG, PNG, GIF, or WebP up to 2 MB; unsupported or oversized files return `link_card_unavailable` with a `reason`.",
    request: { params: organizationParamSchema, body: jsonBody(linkImageBodySchema, { url: 'https://example.org/photo.jpg' }) },
    responses: { 200: json('Image asset', imageAssetSchema, mockImageAsset()) },
  }),
});
