// review:unreviewed

import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { linkCardsLimiter, pointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockLinkCardBody, mockLinkCardResponse } from '#/modules/link-cards/link-cards-mocks';
import { linkCardBodySchema, linkCardResponseSchema } from '#/modules/link-cards/link-cards-schema';
import { organizationParamSchema } from '#/schemas';

/** Each request may fetch a page and have Transloadit copy two images from another site: it costs five points. */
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
      'Reads the head of the page at a URL (under size, timeout, redirect, and public-network limits) and returns its title and a link card: description, kind, the player a `video` page declares on its own site, and WebP copies of its preview image and icon in the public bucket. A page that asks for a sign-in gives a `signIn` card with only its URL and site icon. Results are cached per tenant for 1 hour and failures for 5 minutes. Returns `link_card_unavailable` with a `reason` when no card can be resolved.',
    request: { params: organizationParamSchema, body: jsonBody(linkCardBodySchema, mockLinkCardBody()) },
    responses: { 200: json('Page title and link card', linkCardResponseSchema, mockLinkCardResponse()) },
  }),
});
