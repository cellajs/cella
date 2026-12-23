// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { linkCardRoutes } from '#/modules/link-cards/link-cards-routes';
import { resolveCard } from '#/modules/link-cards/operations/resolve-card';

const app = new OpenAPIHono<Env>();

app.openapi(linkCardRoutes.resolveLinkCard, async (ctx) => {
  const { url, refresh } = ctx.req.valid('json');
  return ctx.json(await resolveCard(url, { tenantId: ctx.var.tenantId, organizationId: ctx.var.organization.id }, refresh), 200);
});

export const linkCardHandlers = app;
