// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { Env, RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { requireSwitchOn } from '#/middlewares/config-switch';
import { mcpRoutes } from '#/modules/mcp/mcp-routes';
import { answerMcpMessage, InsufficientScopeError, isProtocolVersion, type JsonRpcResponse, protocolVersions } from '#/modules/mcp/mcp-server';
import { getMcpTools } from '#/modules/mcp/mcp-tools';
import { bearerChallenge, protectedResourceMetadata } from '#/modules/oauth-server/resources';

const app = new OpenAPIHono<Env>();

/** Outside the range JSON-RPC reserves (-32768 to -32000), where MCP defines its own codes. */
const insufficientScopeCode = -31403;

const insufficientScope = ({ id, scope }: InsufficientScopeError) =>
  ({
    jsonrpc: '2.0',
    id,
    error: { code: insufficientScopeCode, message: 'insufficient_scope', data: { scope } },
  }) satisfies JsonRpcResponse;

/** Scope step-up challenge (RFC 6750 3.1) listing missing scopes for client re-authorization. */
const scopeChallenge = ({ tenantId, organizationId }: { tenantId: string; organizationId: string }, scopes: string[]) =>
  bearerChallenge(
    { type: 'mcp', tenantId: tenantId.toLowerCase(), organizationId },
    { error: 'insufficient_scope', scope: [...new Set(scopes)].join(' ') },
  );

const appOrigin = new URL(appConfig.frontendUrl).origin;

/** Rejects cross-origin requests (403, DNS rebinding protection) and unsupported protocol revisions (400). */
const requireAllowedTransport = (ctx: RequestContext) => {
  const origin = ctx.req.header('origin');
  if (origin !== undefined && origin !== appOrigin) throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'invalid_origin' } });

  const version = ctx.req.header('mcp-protocol-version');
  // Problem body lets stateless-revision clients detect an older server and send `initialize`.
  if (version !== undefined && !isProtocolVersion(version)) {
    throw new AppError(400, 'invalid_request', 'info', { meta: { reason: 'unsupported_protocol_version', supported: [...protocolVersions] } });
  }
};

app.openapi(mcpRoutes.getMcpProtectedResourceMetadata, async (ctx) => {
  const { tenantId, organizationId } = ctx.req.valid('param');
  return ctx.json(protectedResourceMetadata({ type: 'mcp', tenantId: tenantId.toLowerCase(), organizationId }), 200);
});

// The endpoint opens no stream (GET) and holds no session to end (DELETE).
app.on(['GET', 'DELETE'], '/', (ctx) => {
  requireSwitchOn({ service: 'mcp' });
  return ctx.body(null, 405, { Allow: 'POST' });
});

app.openapi(mcpRoutes.receiveMcpMessage, async (ctx) => {
  requireAllowedTransport(ctx);
  const body: unknown = ctx.req.valid('json');
  const tools = await getMcpTools();

  // Keep scope errors per call in batches to prevent duplicate retries; the 200 header still carries the challenge.
  if (Array.isArray(body) && body.length > 0) {
    const responses: JsonRpcResponse[] = [];
    const missingScopes: string[] = [];
    for (const message of body) {
      const response = await answerMcpMessage(ctx, message, tools).catch((error) => {
        if (!(error instanceof InsufficientScopeError)) throw error;
        missingScopes.push(error.scope);
        return insufficientScope(error);
      });
      if (response) responses.push(response);
    }
    if (missingScopes.length) ctx.header('WWW-Authenticate', scopeChallenge(ctx.req.valid('param'), missingScopes));
    return responses.length ? ctx.json(responses, 200) : ctx.body(null, 202);
  }

  try {
    const response = await answerMcpMessage(ctx, body, tools);
    return response ? ctx.json(response, 200) : ctx.body(null, 202);
  } catch (error) {
    if (!(error instanceof InsufficientScopeError)) throw error;
    ctx.header('WWW-Authenticate', scopeChallenge(ctx.req.valid('param'), [error.scope]));
    return ctx.json(insufficientScope(error), 403);
  }
});

export const mcpHandlers = app;
