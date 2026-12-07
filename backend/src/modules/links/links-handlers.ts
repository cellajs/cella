import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { type ProductEntityType, visitorViews } from 'shared';
import { productLinkLetter } from 'shared/numbered-products';
import { productShareLink, sharedRowUrl } from 'shared/product-share-link';
import { shareCodeLength } from 'shared/share-link';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { publicTenantRead } from '#/db/tenant-context';
import { type ChannelShareLink, onBackendModuleRegister, type ProductShareLink } from '#/lib/module';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { setShareAnswerHeaders, type VisitorView } from '#/modules/entities/visitor-view';
import { linkPreviewPage, sharedRowPage, shareNotFoundPage } from '#/modules/links/link-preview-page';
import { findChannelByCode, findSharedRow } from '#/modules/links/links-queries';
import { linkRoutes } from '#/modules/links/links-routes';
import { accessFrom } from '#/permissions/access';

const channelPreviews = new Map<string, ChannelShareLink['preview']>();
const productPreviews = new Map<string, ProductShareLink['preview']>();
const sharedViews = new Map<ProductEntityType, VisitorView>();

onBackendModuleRegister(({ name, productEntity, channelShareLink, productShareLink, visitorView }) => {
  if (channelShareLink) channelPreviews.set(channelShareLink.channelType, channelShareLink.preview);
  if (visitorView) {
    if (!productEntity || !visitorViews[productEntity])
      throw new Error(`Module '${name}' declares a visitor view of a product without visitorView()`);
    sharedViews.set(productEntity, visitorView);
  }
  if (!productShareLink) return;
  const letter = productEntity && productLinkLetter(productEntity);
  if (!letter) throw new Error(`Module '${name}' previews share links of a product that numberedProducts does not number`);
  productPreviews.set(letter, productShareLink.preview);
});

const notFound = () => new AppError(404, 'not_found', 'warn', { willRedirect: true });

/** Whether a share link's label names the row: absent, or its type's letter and its number. It grants nothing. */
const labelNames = (entityType: ProductEntityType, row: Record<string, unknown>, key: string | undefined) =>
  key === undefined || key === `${productLinkLetter(entityType)}${row.number}`;

/**
 * The page of a share link: the unfurl of the row its code opens, which sends a browser on to the share's app page.
 * Every refusal answers `shareNotFoundPage` after the same reads, save a code no row holds and a tenant that serves no
 * public read, which skip the row's read.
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

app.openapi(linkRoutes.previewChannelLink, async (ctx) => {
  const { code } = ctx.req.valid('param');
  if (code.length === shareCodeLength) return sharePage(ctx, code);
  const channel = await findChannelByCode(ctx, code);
  const preview = channel && channelPreviews.get(channel.channelType);
  const page = channel && preview && (await publicTenantRead(channel.tenantId, (readCtx) => preview(readCtx, channel)));
  if (!page) throw notFound();
  return ctx.html(linkPreviewPage(page));
});

app.openapi(linkRoutes.previewProductLink, async (ctx) => {
  const { code, key } = ctx.req.valid('param');
  if (code.length === shareCodeLength) return sharePage(ctx, code, key);
  const channel = await findChannelByCode(ctx, code);
  const preview = productPreviews.get(key[0]);
  const number = Number(key.slice(1));
  const page = channel && preview && (await publicTenantRead(channel.tenantId, (readCtx) => preview(readCtx, channel, number)));
  if (!page) throw notFound();
  return ctx.html(linkPreviewPage(page));
});

export const linkHandlers = app;
