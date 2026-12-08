import { z } from '@hono/zod-openapi';
import { accessScopes } from 'shared';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, publicGuard, tenantGuard, tokenGuard } from '#/middlewares/guard';
import { mcpRequestLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockProtectedResourceResponse } from '#/modules/oauth-server/oauth-server-mocks';
import { protectedResourceSchema } from '#/modules/oauth-server/oauth-server-schema';
import { tenantOrgParamSchema, translatedError } from '#/schemas';

/** Where the MCP endpoint is mounted, in the API process and the MCP worker alike: the path a token's audience names. */
export const mcpMountPath = '/tenants/:tenantId/organizations/:organizationId/mcp';

/** A JSON-RPC 2.0 error response: what one call outside the token's scopes answers with. */
const jsonRpcErrorSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]),
  error: z.object({ code: z.number().int(), message: z.string(), data: z.unknown().optional() }),
});

/** Messages one JSON-RPC batch may carry: the handler runs them one after another, and the limiter charges the batch once. */
const mcpMaxBatchSize = 20;

/**
 * One JSON-RPC message, or a batch; the handler answers a message that is no request object with Invalid Request. An
 * array reaches the second branch only when it is longer than a batch may be, so that refusal names the cap.
 */
const mcpBodySchema = z.union([
  z.array(z.unknown()).max(mcpMaxBatchSize),
  z.unknown().refine((body) => !Array.isArray(body), translatedError('error:invalid_max_items', { max: mcpMaxBatchSize, name: 'messages' })),
]);

export const mcpRoutes = createXRoutes(['mcp', 'cella'], {
  getMcpProtectedResourceMetadata: xRoute({
    method: 'get',
    path: '/.well-known/oauth-protected-resource',
    xEnabledBy: { service: 'mcp' },
    xGuard: [publicGuard],
    summary: 'Protected resource metadata',
    description:
      'RFC 9728 metadata of this organization MCP server: its resource identifier, the authorization server that issues tokens for it, and the scopes it understands.',
    request: { params: tenantOrgParamSchema },
    responses: { 200: json('Protected resource metadata', protectedResourceSchema, mockProtectedResourceResponse('mcp')) },
  }),
  handleMcp: xRoute({
    method: 'post',
    path: '/',
    xEnabledBy: { service: 'mcp' },
    xGuard: [tokenGuard, tenantGuard, orgGuard],
    // Each tool call checks its own scope; a token that holds none of them reaches nothing here.
    xScope: accessScopes.all,
    xRateLimiter: [mcpRequestLimiter],
    summary: 'MCP endpoint',
    description:
      'Model Context Protocol (JSON-RPC 2.0 over Streamable HTTP) endpoint, for the revisions that open with initialize. Requires an access token from the authorization server; exposes the MCP tools that modules registered (initialize, tools/list, tools/call). A missing token answers 401 with a WWW-Authenticate challenge naming where to find the authorization server metadata, and an invalid token or an API key adds invalid_token. A call outside the token scopes answers 403 with a WWW-Authenticate challenge naming the scope to step up to; in a batch it gets its own insufficient_scope error, the other calls keep their results, and the 200 carries the challenge. A browser Origin other than the app answers 403, and an MCP-Protocol-Version this server does not implement answers 400. GET and DELETE answer 405: the endpoint opens no stream and holds no session.',
    request: { params: tenantOrgParamSchema, body: jsonBody(mcpBodySchema) },
    responses: {
      200: json('JSON-RPC response', z.any()),
      202: { description: 'Notification accepted\n\nEvery message was a notification or a response, which takes no answer.' },
      403: {
        description:
          'Forbidden\n\nA call that needs a scope the token lacks answers a JSON-RPC `insufficient_scope` error. A tenant or organization the caller has no part in, or a browser page on another origin, answers a problem body.',
        content: { 'application/json': { schema: jsonRpcErrorSchema }, ...errors(403)[403].content },
        headers: z.object({
          'WWW-Authenticate': z.string().optional().openapi({
            description: "On a call outside the token scopes: the scope to step up to, and where to find the authorization server's metadata.",
          }),
        }),
      },
    },
  }),
});
