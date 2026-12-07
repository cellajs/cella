import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { type ProductEntityType, visitorViews } from 'shared';
import { productLinkLetter } from 'shared/numbered-products';
import { productShareLink, sharedRowUrl } from 'shared/product-share-link';
import type { Env } from '#/core/context';
import { publicTenantRead } from '#/db/tenant-context';
import { onBackendModuleRegister } from '#/lib/module';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { setShareAnswerHeaders, type VisitorView } from '#/modules/entities/visitor-view';
import { sharedRowPage, shareNotFoundPage } from '#/modules/links/link-preview-page';
import { findSharedRow } from '#/modules/links/links-queries';
import { linkRoutes } from '#/modules/links/links-routes';
import { accessFrom } from '#/permissions/access';

const sharedViews = new Map<ProductEntityType, VisitorView>();

onBackendModuleRegister(({ name, productEntity, visitorView }) => {
  if (!visitorView) return;
  if (!productEntity || !visitorViews[productEntity]) throw new Error(`Module '${name}' declares a visitor view of a product without visitorView()`);
  sharedViews.set(productEntity, visitorView);
});

/** Whether a share link's label names the row: absent, or its type's letter and its number. It grants nothing. */
const labelNames = (entityType: ProductEntityType, row: Record<string, unknown>, key: string | undefined) =>
  key === undefined || key === `${productLinkLetter(entityType)}${row.number}`;

/**
 * The page of a share link: the unfurl of the row its code opens, which sends a browser on to the share's app page.
 * Every refusal answers `shareNotFoundPage` after the same reads, save a code no row holds and a tenant that serves no
 * public read, which skip the row's read. A code of another length is one no row holds.
 */
const sharePage = async (ctx: Context<Env>, code: string, key?: string) => {
  setShareAnswerHeaders(ctx);
  ctx.set('shareCode', code);
  const shared = await findSharedRow(ctx, code);
  const view = shared && sharedViews.get(shared.entityType);
  const page =
    shared &&
    view &&
    (await publicTenantRead(shared.tenantId, async (readCtx) => {
      const row = await readSharedRow(readCtx, shared.entityType, accessFrom(ctx), shared.id);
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
