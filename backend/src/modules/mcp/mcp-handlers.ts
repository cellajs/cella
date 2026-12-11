// review status:unreviewed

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

/** The scope step-up challenge (RFC 6750 3.1) names the missing scopes: the client re-authorizes with them and retries. */
const scopeChallenge = ({ tenantId, organizationId }: { tenantId: string; organizationId: string }, scopes: string[]) =>
  bearerChallenge(
    { type: 'mcp', tenantId: tenantId.toLowerCase(), organizationId },
    { error: 'insufficient_scope', scope: [...new Set(scopes)].join(' ') },
  );

const appOrigin = new URL(appConfig.frontendUrl).origin;

/** Refuses a page on another origin (403, against DNS rebinding) and an unimplemented protocol revision (400). */
const requireAllowedTransport = (ctx: RequestContext) => {
  const origin = ctx.req.header('origin');
  if (origin !== undefined && origin !== appOrigin) throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'invalid_origin' } });

  const version = ctx.req.header('mcp-protocol-version');
  // A problem body: a stateless-revision client takes it for an older server's answer and sends `initialize`.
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

  // A scope error stays per call: one 403 for the batch would make a retrying client run the earlier calls twice.
  // The 200 still carries the challenge for a client that steps up on the header.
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
