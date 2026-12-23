// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { checkSlugOp } from '#/modules/entities/operations/check-slug';
import { createOrganizationsOp } from '#/modules/organization/operations/create-organizations';
import { deleteOrganizationsOp } from '#/modules/organization/operations/delete-organizations';
import { getOrganizationOp } from '#/modules/organization/operations/get-organization';
import { getOrganizationsOp } from '#/modules/organization/operations/get-organizations';
import { publishOrganizationOp } from '#/modules/organization/operations/publish-organization';
import { updateOrganizationOp } from '#/modules/organization/operations/update-organization';
import { organizationRoutes } from '#/modules/organization/organization-routes';
import { readListPage } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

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

app.openapi(organizationRoutes.batchDeleteOrganizations, async (ctx) => {
  const { ids } = ctx.req.valid('json');
  return ctx.json(await deleteOrganizationsOp(ctx, ids), 200);
});

export const organizationHandlers = app;

const wildcardApp = new OpenAPIHono<Env>();

wildcardApp.openapi(organizationRoutes.batchCreateOrganizations, async (ctx) =>
  ctx.json(await createOrganizationsOp(ctx, ctx.req.valid('json')), 201),
);

wildcardApp.openapi(organizationRoutes.checkOrganizationSlug, async (ctx) =>
  ctx.json(await checkSlugOp(ctx, ctx.req.valid('json').slug, { entityType: 'organization' }), 200),
);

wildcardApp.openapi(organizationRoutes.listOrganizations, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => getOrganizationsOp(ctx, query, page)), 200);
});

/** Mounted at the `-` wildcard tenant: the list and the slug check across tenants, and the create, which mints its own tenant. */
export const organizationWildcardHandlers = wildcardApp;
