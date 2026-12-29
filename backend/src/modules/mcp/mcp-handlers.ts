// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env, RequestContext } from '#/core/context';
import { requireSwitchOn } from '#/middlewares/config-switch';
import { mcpRoutes } from '#/modules/mcp/mcp-routes';
import { handleMcpMessage } from '#/modules/mcp/mcp-server';
import { getMcpTools } from '#/modules/mcp/mcp-tools';
import { bearerChallenge, protectedResourceMetadata } from '#/modules/oauth-server/resources';

const app = new OpenAPIHono<Env>();

const appOrigin = new URL(appConfig.frontendUrl).origin;

/** Rejects a request from another origin with 403: a page that rebinds DNS to this host reaches no tool. */
const requireAllowedOrigin = (ctx: RequestContext) => {
  const origin = ctx.req.header('origin');
  if (origin !== undefined && origin !== appOrigin) throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'invalid_origin' } });
};

app.openapi(mcpRoutes.getMcpProtectedResourceMetadata, async (ctx) => {
  const { organizationId } = ctx.req.valid('param');
  return ctx.json(protectedResourceMetadata({ type: 'mcp', organizationId: organizationId.toLowerCase() }), 200);
});

// The endpoint opens no stream (GET) and holds no session to end (DELETE).
app.on(['GET', 'DELETE'], '/', (ctx) => {
  requireSwitchOn({ service: 'mcp' });
  return ctx.body(null, 405, { Allow: 'POST' });
});

app.openapi(mcpRoutes.receiveMcpMessage, async (ctx) => {
  requireAllowedOrigin(ctx);
  const reply = await handleMcpMessage(ctx, ctx.req.valid('json'), await getMcpTools());
  if (!reply) return ctx.body(null, 202);
  if (reply.status === 200) return ctx.json(reply.body, 200);
  if (reply.status === 403) {
    // The client re-authorizes for this scope (RFC 6750 3.1).
    const { organizationId } = ctx.var;
    ctx.header('WWW-Authenticate', bearerChallenge({ type: 'mcp', organizationId }, { error: 'insufficient_scope', scope: reply.scope }));
  }
  return ctx.json(reply.body, reply.status);
});

export const mcpHandlers = app;
