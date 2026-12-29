// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { connectionRoutes, ltiConnectionRoutes } from '#/modules/connections/connections-routes';
import { createConnectionOp } from '#/modules/connections/operations/create-connection';
import { createLtiRegistrationLinkOp } from '#/modules/connections/operations/create-lti-registration-link';
import { deleteConnectionOp } from '#/modules/connections/operations/delete-connection';
import { deleteLtiConnectionOp } from '#/modules/connections/operations/delete-lti-connection';
import { listConnectionsOp } from '#/modules/connections/operations/list-connections';
import { listLtiConnectionsOp } from '#/modules/connections/operations/list-lti-connections';
import { updateConnectionOp } from '#/modules/connections/operations/update-connection';
import { updateLtiConnectionOp } from '#/modules/connections/operations/update-lti-connection';
import { readListPage, sliceOf } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

app.openapi(connectionRoutes.listConnections, async (ctx) => {
  const connections = await listConnectionsOp(ctx, ctx.req.valid('param').tenantId);
  return ctx.json(await readListPage(ctx, ctx.req.valid('query'), async (page) => sliceOf(connections, page)), 200);
});

app.openapi(connectionRoutes.createConnection, async (ctx) =>
  ctx.json(await createConnectionOp(ctx, ctx.req.valid('param').tenantId, ctx.req.valid('json')), 201),
);

app.openapi(connectionRoutes.updateConnection, async (ctx) => {
  const { tenantId, connectionId } = ctx.req.valid('param');
  return ctx.json(await updateConnectionOp(ctx, { id: connectionId, organizationId: tenantId }, ctx.req.valid('json')), 200);
});

app.openapi(connectionRoutes.deleteConnection, async (ctx) => {
  const { tenantId, connectionId } = ctx.req.valid('param');
  await deleteConnectionOp(ctx, { id: connectionId, organizationId: tenantId, kind: 'sso' });
  return ctx.body(null, 204);
});

export const connectionHandlers = app;

const ltiApp = new OpenAPIHono<Env>();

ltiApp.openapi(ltiConnectionRoutes.listLtiConnections, async (ctx) => {
  const connections = await listLtiConnectionsOp(ctx);
  return ctx.json(await readListPage(ctx, ctx.req.valid('query'), async (page) => sliceOf(connections, page)), 200);
});

ltiApp.openapi(ltiConnectionRoutes.createLtiRegistrationLink, async (ctx) => ctx.json(await createLtiRegistrationLinkOp(ctx), 200));

ltiApp.openapi(ltiConnectionRoutes.updateLtiConnection, async (ctx) =>
  ctx.json(await updateLtiConnectionOp(ctx, ctx.req.valid('param').ltiConnectionId, ctx.req.valid('json')), 200),
);

ltiApp.openapi(ltiConnectionRoutes.deleteLtiConnection, async (ctx) => {
  await deleteLtiConnectionOp(ctx, ctx.req.valid('param').ltiConnectionId);
  return ctx.body(null, 204);
});

export const ltiConnectionHandlers = ltiApp;
