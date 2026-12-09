import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ProductEntityType } from 'shared';
import { productLinkLetter } from 'shared/numbered-products';
import { productShareLink, sharedRowUrl } from 'shared/product-share-link';
import type { Env } from '#/core/context';
import { publicTenantRead } from '#/db/tenant-context';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { mountedVisitorViews, presentShareCode } from '#/modules/entities/visitor-view';
import { sharedRowPage, shareNotFoundPage } from '#/modules/links/link-preview-page';
import { findSharedRow } from '#/modules/links/links-queries';
import { linkRoutes } from '#/modules/links/links-routes';

/** Whether a share link's label names the row; the label opens nothing. */
const labelNames = (entityType: ProductEntityType, row: Record<string, unknown>, key: string | undefined) =>
  key === undefined || key === `${productLinkLetter(entityType)}${row.number}`;

/** Refusals make the same reads, except that an unknown code or a tenant with no public read skips the row read. */
const sharePage = async (ctx: Context<Env>, code: string, key?: string) => {
  const access = presentShareCode(ctx, code);
  const shared = await findSharedRow(ctx, code);
  const view = shared && mountedVisitorViews.get(shared.entityType);
  const page =
    shared &&
    view &&
    (await publicTenantRead(shared.tenantId, async (readCtx) => {
      const row = await readSharedRow(readCtx, shared.entityType, access);
      if (!row || !labelNames(shared.entityType, row, key)) return undefined;
      const unfurl = view.unfurl(view.schema.parse(await view.view(readCtx, row)));
      const link = productShareLink(code, shared.entityType, typeof row.number === 'number' ? row.number : 0);
      return sharedRowPage(unfurl, link, sharedRowUrl(shared.tenantId, shared.entityType, code));
    }));
  return page ? ctx.html(page, 200) : ctx.html(shareNotFoundPage, 404);
};

const app = new OpenAPIHono<Env>();

app.openapi(linkRoutes.previewShareLink, (ctx) => sharePage(ctx, ctx.req.valid('param').code));

app.openapi(linkRoutes.previewLabeledShareLink, (ctx) => {
  const { code, key } = ctx.req.valid('param');
  return sharePage(ctx, code, key);
});

export const linkHandlers = app;
