// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import { productLinkLetter } from 'shared/numbered-products';
import { productShareLink, sharedRowUrl } from 'shared/product-share-link';
import type { Env, RequestContext } from '#/core/context';
import { visitorTenantRead } from '#/db/tenant-transaction';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { mountedVisitorViews, presentShareCode } from '#/modules/entities/visitor-view';
import { sharedRowPage, shareNotFoundPage } from '#/modules/share-links/share-link-page';
import { findSharedRow } from '#/modules/share-links/share-links-queries';
import { shareLinkRoutes } from '#/modules/share-links/share-links-routes';

/** Whether a share link's label names the row; the label opens nothing. */
const labelMatchesRow = (entityType: ProductEntityType, row: Record<string, unknown>, label: string | undefined) =>
  label === undefined || label === `${productLinkLetter(entityType)}${row.number}`;

/** Refusals read alike; an unknown code, an unmounted visitor view or a tenant with no visitor read skips the row read. */
const sharePage = async (ctx: RequestContext, code: string, label?: string) => {
  const access = presentShareCode(ctx, code);
  const shared = await findSharedRow(ctx, code);
  const view = shared && mountedVisitorViews.get(shared.entityType);
  const page =
    shared &&
    view &&
    (await visitorTenantRead(shared.tenantId, async (readCtx) => {
      const row = await readSharedRow(readCtx, shared.entityType, access);
      if (!row || !labelMatchesRow(shared.entityType, row, label)) return undefined;
      const unfurl = view.unfurl(view.schema.parse(await view.view(readCtx, row)));
      const link = productShareLink(code, shared.entityType, typeof row.number === 'number' ? row.number : 0);
      return sharedRowPage(unfurl, link, sharedRowUrl(shared.tenantId, shared.entityType, code));
    }));
  return page ? ctx.html(page, 200) : ctx.html(shareNotFoundPage, 404);
};

const app = new OpenAPIHono<Env>();

app.openapi(shareLinkRoutes.openShareLink, (ctx) => sharePage(ctx, ctx.req.valid('param').code));

app.openapi(shareLinkRoutes.openLabeledShareLink, (ctx) => {
  const { code, label } = ctx.req.valid('param');
  return sharePage(ctx, code, label);
});

export const shareLinkHandlers = app;
