import { OpenAPIHono } from '@hono/zod-openapi';
import { productLinkLetter } from 'shared/numbered-products';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { publicTenantRead } from '#/db/tenant-context';
import { type ChannelShareLink, onBackendModuleRegister, type ProductShareLink } from '#/lib/module';
import { linkPreviewPage } from '#/modules/links/link-preview-page';
import { findChannelByCode } from '#/modules/links/links-queries';
import { linkRoutes } from '#/modules/links/links-routes';

const channelPreviews = new Map<string, ChannelShareLink['preview']>();
const productPreviews = new Map<string, ProductShareLink['preview']>();

onBackendModuleRegister(({ name, productEntity, channelShareLink, productShareLink }) => {
  if (channelShareLink) channelPreviews.set(channelShareLink.channelType, channelShareLink.preview);
  if (!productShareLink) return;
  const letter = productEntity && productLinkLetter(productEntity);
  if (!letter) throw new Error(`Module '${name}' previews share links of a product that numberedProducts does not number`);
  productPreviews.set(letter, productShareLink.preview);
});

const notFound = () => new AppError(404, 'not_found', 'warn', { willRedirect: true });

const app = new OpenAPIHono<Env>();

app.openapi(linkRoutes.previewChannelLink, async (ctx) => {
  const channel = await findChannelByCode(ctx, ctx.req.valid('param').code);
  const preview = channel && channelPreviews.get(channel.channelType);
  const page = channel && preview && (await publicTenantRead(channel.tenantId, (tx) => preview({ var: { db: tx } }, channel)));
  if (!page) throw notFound();
  return ctx.html(linkPreviewPage(page));
});

app.openapi(linkRoutes.previewProductLink, async (ctx) => {
  const { code, key } = ctx.req.valid('param');
  const channel = await findChannelByCode(ctx, code);
  const preview = productPreviews.get(key[0]);
  const number = Number(key.slice(1));
  const page = channel && preview && (await publicTenantRead(channel.tenantId, (tx) => preview({ var: { db: tx } }, channel, number)));
  if (!page) throw notFound();
  return ctx.html(linkPreviewPage(page));
});

export const linkHandlers = app;
