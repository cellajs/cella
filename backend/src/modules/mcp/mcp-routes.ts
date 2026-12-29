// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, publicGuard, tenantGuard, tokenGuard } from '#/middlewares/guard';
import { mcpRequestLimiter } from '#/middlewares/rate-limiter/limiters';
import { jsonRpcErrorSchema, jsonRpcResponseSchema } from '#/modules/mcp/mcp-schema';
import { mockProtectedResourceResponse } from '#/modules/oauth-server/oauth-server-mocks';
import { protectedResourceSchema } from '#/modules/oauth-server/oauth-server-schema';
import { mcpReadScopes } from '#/modules/oauth-server/resources';
import { organizationParamSchema } from '#/schemas';

/** MCP endpoint mount path used as the access token audience. */
export const mcpMountPath = '/organizations/:organizationId/mcp';

/** What the endpoint itself responds with on an error status; the middleware ahead of it responds with a problem body. */
const jsonRpcError = { 'application/json': { schema: jsonRpcErrorSchema } };

export const mcpRoutes = createXRoutes(['mcp', 'cella'], {
  getMcpProtectedResourceMetadata: xRoute({
    method: 'get',
    path: '/.well-known/oauth-protected-resource',
    xEnabledBy: { service: 'mcp' },
    xGuard: [publicGuard],
    summary: 'Protected resource metadata',
    description:
      "Returns RFC 9728 metadata for this organization's MCP endpoint, including its resource identifier, authorization server, and supported scopes.",
    request: { params: organizationParamSchema },
    responses: { 200: json('Protected resource metadata', protectedResourceSchema, mockProtectedResourceResponse('mcp')) },
  }),
  receiveMcpMessage: xRoute({
    method: 'post',
    path: '/',
    xEnabledBy: { service: 'mcp' },
    xGuard: [tokenGuard, tenantGuard, orgGuard],
    // Each tool call checks its own scope. A token without any scope gets a challenge for the read scopes.
    xScope: mcpReadScopes,
    xRateLimiter: [mcpRequestLimiter],
    summary: 'MCP endpoint',
    description:
      'Handles one Model Context Protocol message (JSON-RPC 2.0 over Streamable HTTP) authenticated with an authorization server access token. The `MCP-Protocol-Version` header selects the revision: `2026-07-28` (`server/discover`, `tools/list`, `tools/call`, with the protocol version and client capabilities in the `_meta` of each request), or, with an older supported revision or no header, the revisions that open with `initialize`. Missing tokens return 401 with a `WWW-Authenticate` metadata challenge (adding `invalid_token` for invalid tokens or API keys); out-of-scope calls return 403 with a step-up scope challenge. Disallowed browser `Origin` headers return 403, and `GET`/`DELETE` return 405 because no streams or sessions are maintained.',
    request: { params: organizationParamSchema, body: jsonBody(z.unknown()) },
    responses: {
      200: json('JSON-RPC response', jsonRpcResponseSchema),
      202: { description: 'Message accepted\n\nThe message was a notification or a response, which gets no reply.' },
      400: {
        description:
          'Bad request\n\nReturns a JSON-RPC error for an unsupported `MCP-Protocol-Version` (`-32022`, with the `supported` revisions). Under `2026-07-28` it also reports an invalid message (`-32600`), a `_meta` without the required fields (`-32602`) and headers that differ from the body (`-32020`). A request that fails validation gets a problem response.',
        content: { ...jsonRpcError, ...errors(400)[400].content },
      },
      403: {
        description:
          'Forbidden\n\nReturns a JSON-RPC `insufficient_scope` error when a call exceeds the token scopes, or a problem response for an inaccessible organization or a disallowed browser origin.',
        content: { ...jsonRpcError, ...errors(403)[403].content },
        headers: z.object({
          'WWW-Authenticate': z.string().optional().openapi({
            description: 'Returned for out-of-scope calls, specifying the required step-up scope and the authorization server metadata URL.',
          }),
        }),
      },
      404: {
        description:
          'Not found\n\nReturns a JSON-RPC error (`-32601`) for a method that `2026-07-28` does not define, or a problem response for an unknown organization.',
        content: { ...jsonRpcError, ...errors(404)[404].content },
      },
    },
  }),
});
