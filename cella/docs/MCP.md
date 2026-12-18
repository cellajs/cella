<!-- review:unreviewed -->
# MCP

This page covers the MCP service: one [Model Context Protocol](https://modelcontextprotocol.io) endpoint per organization, exposing opted-in routes as MCP tools to clients with an [OAuth 2.1](https://oauth.net/2.1/) access token.

### TL;DR

An AI client connects to `<mcpUrl>/tenants/<tenant>/organizations/<org>/mcp` with an access token from the OAuth service and nothing else. You turn an ordinary route into an MCP tool with `xMcpTool`, and it runs as the person or service account behind the access token. A call outside the access token's scopes gets an answer naming the scope to step up to.

## How it fits

```text
AI client (Claude Desktop, VS Code, a CI job)
        │  JSON-RPC over HTTP, Bearer access token
        ▼
MCP endpoint  /tenants/<tenant>/organizations/<org>/mcp
  ├─ tokenGuard → tenantGuard → orgGuard
  ├─ tools/list: every route that carries xMcpTool
  └─ tools/call: scope check, input validation, the route in-process
        │
        ▼
the route: its guards, limiters and handler, as for a REST request
```

The reverse proxy routes `/mcp/*` to the MCP service. It mounts the module routes for tool calls, but serves only the MCP routes. `pnpm dev` starts it beside the API.

## Discovery and tokens

The MCP endpoint takes only access tokens. Sessions and API keys are refused on purpose: every call traces to a consent or to a service account's `client_credentials` grant.

| Request | Response |
| --- | --- |
| The protected-resource metadata (`…/mcp/.well-known/oauth-protected-resource`, or the RFC 9728 location under the origin root) | The resource identifier, the authorization server and the read scopes a client starts with (RFC 9728) |
| A call without an access token | 401 with a `WWW-Authenticate` challenge that says where the metadata lives |
| An invalid access token, or an API key | 401 with the same challenge, naming `invalid_token` and why |
| An access token for another tenant or another organization's endpoint | 401: the audience must be this endpoint or the tenant's REST API |
| `tools/call` outside the access token's scopes | 403 with a `WWW-Authenticate` challenge and a JSON-RPC error, both naming the scope to step up to |

A client follows the challenge to the OAuth service and retries with an access token bound to this organization's API resource. A 403 challenge names only the scope the call lacks, never the scopes the access token holds. A client asks for both when it consents again.

## MCP tools are routes

You opt a route in with `xMcpTool` in its `xRoute` config:

```ts
xMcpTool: { entity: 'attachment' },
```

Its guards must accept an access token, since a tool call carries nothing else. A tool route behind a cookie-only guard is refused when its module loads.

The OpenAPI spec shows it under `x-mcp-tool`. The rest of a tool is derived from the route:

| Tool field | Source |
| --- | --- |
| `name` | The route's `operationId`: its key in `createXRoutes` unless set |
| `title`, `description` | The route's `summary` and `description`: a model reads both |
| `inputSchema` | The route's request: path params minus the tenant and organization the endpoint already resolved, the query, and the body |
| Scope, also in `_meta.scope` | `entity` with the method: `GET` needs `<entity>:read`, anything else `<entity>:write` |
| `annotations` | Hints from the method. A `GET` is read-only, any other is destructive: a client asks its user first |

- **Every tool listed.** `tools/list` includes tools the access token may not call. A client sees what to step up to.
- **JSON result.** The route's JSON answer is the tool result.
- **Errors as results.** A refused argument, a permission error or a domain error from the route is a tool result a model can act on.
- **Unknown tool.** A name no tool has answers a JSON-RPC invalid-params error.

The template registers the attachment routes as MCP tools. Your app can add `xMcpTool` to any organization route that answers JSON. Not every operation is a tool, on purpose.

## Transport

JSON-RPC 2.0 over Streamable HTTP, with JSON responses:

- **Revisions.** Only those that open with `initialize`, never the stateless one.
- **Version header.** A request that names a revision the server does not implement is refused.
- **POST only.** A GET or DELETE is not allowed.
- **Same origin.** A request from a browser page on another origin is refused.
- **Batches.** Accepted.
- **Results.** Both a `text` content block and `structuredContent`.
- **Not yet.** No server-initiated stream, no sessions, no resources or prompts.

## Operational constraints

- **Needs the OAuth service.** Turn on `services.oauth`: without it every call is a 401, since no access token can exist.
- **Limits.** A tool call spends the route's limits, plus the endpoint's own limit per account.
- **No internals.** A server error reaches the model without its message.
- **Tool descriptions are model-facing English.** They are not translated.
