// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { checkSlugOp } from '#/modules/entities/operations/check-slug';
import { batchCreateOrganizationsOp } from '#/modules/organization/operations/batch-create-organizations';
import { deleteOrganizationOp } from '#/modules/organization/operations/delete-organization';
import { getOrganizationOp } from '#/modules/organization/operations/get-organization';
import { listOrganizationsOp } from '#/modules/organization/operations/list-organizations';
import { publishOrganizationOp } from '#/modules/organization/operations/publish-organization';
import { updateOrganizationOp } from '#/modules/organization/operations/update-organization';
import { organizationRoutes } from '#/modules/organization/organization-routes';
import { readListPage } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

// The collection routes go before `/{organizationId}`: a custom method is matched before the id param.
app.openapi(organizationRoutes.batchCreateOrganizations, async (ctx) => ctx.json(await batchCreateOrganizationsOp(ctx, ctx.req.valid('json')), 201));

app.openapi(organizationRoutes.checkOrganizationSlug, async (ctx) =>
  ctx.json(await checkSlugOp(ctx, ctx.req.valid('json').slug, { entityType: 'organization' }), 200),
);

app.openapi(organizationRoutes.listOrganizations, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listOrganizationsOp(ctx, query, page)), 200);
});

app.openapi(organizationRoutes.getOrganization, async (ctx) => {
  const { include } = ctx.req.valid('query');
  return ctx.json(await getOrganizationOp(ctx, ctx.req.valid('param').organizationId, include), 200);
});

app.openapi(organizationRoutes.updateOrganization, async (ctx) => {
  return ctx.json(await updateOrganizationOp(ctx, ctx.req.valid('param').organizationId, ctx.req.valid('json')), 200);
});

app.openapi(organizationRoutes.publishOrganization, async (ctx) => {
  return ctx.json(await publishOrganizationOp(ctx, ctx.req.valid('param').organizationId), 200);
});

app.openapi(organizationRoutes.deleteOrganization, async (ctx) => {
  await deleteOrganizationOp(ctx);
  return ctx.body(null, 204);
});

export const organizationHandlers = app;
