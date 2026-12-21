// review:unreviewed

import { z } from '@hono/zod-openapi';
import { accessScopes } from 'shared';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, publicGuard, tenantGuard, tokenGuard } from '#/middlewares/guard';
import { mcpRequestLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockProtectedResourceResponse } from '#/modules/oauth-server/oauth-server-mocks';
import { protectedResourceSchema } from '#/modules/oauth-server/oauth-server-schema';
import { tenantOrgParamSchema, translatedError } from '#/schemas';

/** MCP endpoint mount path used as the access token audience. */
export const mcpMountPath = '/tenants/:tenantId/organizations/:organizationId/mcp';

const jsonRpcErrorSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]),
  error: z.object({ code: z.number().int(), message: z.string(), data: z.unknown().optional() }),
});

/** Caps a batch: the limiter charges it once, and the handler runs its messages one after another. */
const mcpMaxBatchSize = 20;

/** Single JSON-RPC message or batch; oversized arrays reach the second branch, whose rejection specifies the cap. */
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
      "Returns RFC 9728 metadata for this organization's MCP endpoint, including its resource identifier, authorization server, and supported scopes.",
    request: { params: tenantOrgParamSchema },
    responses: { 200: json('Protected resource metadata', protectedResourceSchema, mockProtectedResourceResponse('mcp')) },
  }),
  receiveMcpMessage: xRoute({
    method: 'post',
    path: '/',
    xEnabledBy: { service: 'mcp' },
    xGuard: [tokenGuard, tenantGuard, orgGuard],
    // Each tool call checks its own scope; tokens lacking any listed scope are rejected here.
    xScope: accessScopes.all,
    xRateLimiter: [mcpRequestLimiter],
    summary: 'MCP endpoint',
    description:
      'Handles Model Context Protocol (JSON-RPC 2.0 over Streamable HTTP) requests (`initialize`, `tools/list`, `tools/call`) authenticated with an authorization server access token. Missing tokens return 401 with a `WWW-Authenticate` metadata challenge (adding `invalid_token` for invalid tokens or API keys); out-of-scope calls return 403 with a step-up scope challenge (or per-item `insufficient_scope` errors in a 200 batch response with the challenge). Disallowed browser `Origin` headers return 403, unsupported `MCP-Protocol-Version` headers return 400, and `GET`/`DELETE` return 405 because no streams or sessions are maintained.',
    request: { params: tenantOrgParamSchema, body: jsonBody(mcpBodySchema) },
    responses: {
      200: json('JSON-RPC response', z.any()),
      202: { description: 'Notification accepted\n\nAll messages were notifications or responses requiring no reply.' },
      403: {
        description:
          'Forbidden\n\nReturns a JSON-RPC `insufficient_scope` error when a call exceeds the token scopes, or a problem response for an inaccessible tenant/organization or a disallowed browser origin.',
        content: { 'application/json': { schema: jsonRpcErrorSchema }, ...errors(403)[403].content },
        headers: z.object({
          'WWW-Authenticate': z.string().optional().openapi({
            description: 'Returned for out-of-scope calls, specifying the required step-up scope and the authorization server metadata URL.',
          }),
        }),
      },
    },
  }),
});
