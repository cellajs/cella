// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { productShareLink, sharedRowUrl } from 'shared/product-share-link';
import { linkCodeLength } from 'shared/share-link';
import type { Env, RequestContext } from '#/core/context';
import { visitorTenantRead } from '#/db/tenant-transaction';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { mountedVisitorViews, presentShareCode } from '#/modules/entities/visitor-view';
import { locateLinkOp } from '#/modules/share-links/operations/locate-link';
import { linkCodePage, sharedRowPage, shareNotFoundPage } from '#/modules/share-links/share-link-page';
import { findSharedRow } from '#/modules/share-links/share-links-queries';
import { shareLinkRoutes } from '#/modules/share-links/share-links-routes';

/**
 * A link code answers its page unread: the app page behind the sign-in gate decides who opens the row.
 * Share refusals read alike; an unknown code, an unmounted visitor view or a tenant with no visitor read skips the row read.
 */
const linkPage = async (ctx: RequestContext, code: string) => {
  if (code.length === linkCodeLength) return ctx.html(linkCodePage(code), 200);

  const access = presentShareCode(ctx, code);
  const shared = await findSharedRow(ctx, code);
  const view = shared && mountedVisitorViews.get(shared.entityType);
  const page =
    shared &&
    view &&
    (await visitorTenantRead(shared.tenantId, async (readCtx) => {
      const row = await readSharedRow(readCtx, shared.entityType, access);
      if (!row) return undefined;
      const unfurl = view.unfurl(view.schema.parse(await view.view(readCtx, row)));
      const link = productShareLink(code, shared.entityType, typeof row.number === 'number' ? row.number : 0);
      return sharedRowPage(unfurl, link, sharedRowUrl(shared.tenantId, shared.entityType, code));
    }));
  return page ? ctx.html(page, 200) : ctx.html(shareNotFoundPage, 404);
};

const app = new OpenAPIHono<Env>();

// Ahead of the labeled link, whose path takes any second segment.
app.openapi(shareLinkRoutes.locateLink, async (ctx) => ctx.json(await locateLinkOp(ctx, ctx.req.valid('param').code), 200));

app.openapi(shareLinkRoutes.openShareLink, (ctx) => linkPage(ctx, ctx.req.valid('param').code));

app.openapi(shareLinkRoutes.openLabeledShareLink, (ctx) => linkPage(ctx, ctx.req.valid('param').code));

export const shareLinkHandlers = app;
