// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { createApiKeyOp } from '#/modules/service-accounts/operations/create-api-key';
import { createServiceAccountOp } from '#/modules/service-accounts/operations/create-service-account';
import { listApiKeysOp } from '#/modules/service-accounts/operations/list-api-keys';
import { listServiceAccountsOp } from '#/modules/service-accounts/operations/list-service-accounts';
import { revokeApiKeyOp } from '#/modules/service-accounts/operations/revoke-api-key';
import { updateServiceAccountOp } from '#/modules/service-accounts/operations/update-service-account';
import { serviceAccountRoutes } from '#/modules/service-accounts/service-accounts-routes';
import { readListPage } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

app.openapi(serviceAccountRoutes.createServiceAccount, async (ctx) => ctx.json(await createServiceAccountOp(ctx, ctx.req.valid('json')), 201));

app.openapi(serviceAccountRoutes.listServiceAccounts, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listServiceAccountsOp(ctx, query, page)), 200);
});

app.openapi(serviceAccountRoutes.updateServiceAccount, async (ctx) => {
  return ctx.json(await updateServiceAccountOp(ctx, ctx.req.valid('param').serviceAccountId, ctx.req.valid('json')), 200);
});

app.openapi(serviceAccountRoutes.listApiKeys, async (ctx) => {
  const { serviceAccountId } = ctx.req.valid('param');
  return ctx.json(await readListPage(ctx, ctx.req.valid('query'), (page) => listApiKeysOp(ctx, serviceAccountId, page)), 200);
});

app.openapi(serviceAccountRoutes.createApiKey, async (ctx) => {
  return ctx.json(await createApiKeyOp(ctx, ctx.req.valid('param').serviceAccountId, ctx.req.valid('json')), 201);
});

app.openapi(serviceAccountRoutes.revokeApiKey, async (ctx) => {
  const { serviceAccountId, apiKeyId } = ctx.req.valid('param');
  return ctx.json(await revokeApiKeyOp(ctx, serviceAccountId, apiKeyId), 200);
});

export const serviceAccountHandlers = app;
