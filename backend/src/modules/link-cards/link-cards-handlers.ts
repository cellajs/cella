// review status:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { linkCardRoutes } from '#/modules/link-cards/link-cards-routes';
import { importImage } from '#/modules/link-cards/operations/import-image';
import { resolveCard } from '#/modules/link-cards/operations/resolve-card';

const app = new OpenAPIHono<Env>();

app.openapi(linkCardRoutes.resolveLinkCard, async (ctx) => {
  const { url, refresh } = ctx.req.valid('json');
  return ctx.json(await resolveCard(url, { tenantId: ctx.var.tenantId, organizationId: ctx.var.organization.id }, refresh), 200);
});

app.openapi(linkCardRoutes.importLinkImage, async (ctx) => ctx.json(await importImage(ctx.req.valid('json').url, ctx.var.organization.id), 200));

export const linkCardHandlers = app;
