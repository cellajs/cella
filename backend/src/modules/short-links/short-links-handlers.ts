// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { productShortLink, sharedRowUrl } from 'shared/product-short-link';
import type { Env, RequestContext } from '#/core/context';
import { visitorTenantRead } from '#/db/tenant-transaction';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { mountedVisitorViews, presentLinkCode } from '#/modules/entities/visitor-view';
import { locateLinkOp } from '#/modules/short-links/operations/locate-link';
import { linkCodePage, sharedRowPage } from '#/modules/short-links/short-link-page';
import { findSharedRows } from '#/modules/short-links/short-links-queries';
import { shortLinkRoutes } from '#/modules/short-links/short-links-routes';

/**
 * A shared row answers the unfurl of its visitor view, and its page sends a browser to the share's app page.
 * Every other code answers one page built from the code alone: no row, a row that is not shared, an unmounted visitor view
 * and a tenant with no visitor read. The app page it opens decides for a signed-in reader.
 */
const linkPage = async (ctx: RequestContext, code: string) => {
  const access = presentLinkCode(ctx, code);
  for (const shared of await findSharedRows(ctx, code)) {
    const view = mountedVisitorViews.get(shared.entityType);
    const page =
      view &&
      (await visitorTenantRead(shared.tenantId, async (readCtx) => {
        const row = await readSharedRow(readCtx, shared.entityType, access);
        if (!row) return undefined;
        const unfurl = view.unfurl(view.schema.parse(await view.view(readCtx, row)));
        const link = productShortLink(code, shared.entityType, typeof row.number === 'number' ? row.number : 0);
        return sharedRowPage(unfurl, link, sharedRowUrl(shared.tenantId, shared.entityType, code));
      }));
    if (page) return ctx.html(page, 200);
  }
  return ctx.html(linkCodePage(code), 200);
};

const app = new OpenAPIHono<Env>();

// Ahead of the labeled link, whose path takes any second segment.
app.openapi(shortLinkRoutes.locateLink, async (ctx) => ctx.json(await locateLinkOp(ctx, ctx.req.valid('param').code), 200));

app.openapi(shortLinkRoutes.openShortLink, (ctx) => linkPage(ctx, ctx.req.valid('param').code));

app.openapi(shortLinkRoutes.openLabeledShortLink, (ctx) => linkPage(ctx, ctx.req.valid('param').code));

export const shortLinkHandlers = app;
