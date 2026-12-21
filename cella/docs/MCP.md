<!-- review:unreviewed -->
# MCP

This page covers the MCP service: one [Model Context Protocol](https://modelcontextprotocol.io) endpoint per organization exposing opted-in routes as AI tools.

### TL;DR

AI clients connect to `<mcpUrl>/tenants/<tenant>/organizations/<org>/mcp` with an [OAuth 2.1](./OAUTH.md) access token. Any organization route opted in with `xMcpTool` becomes an MCP tool that executes in-process under the caller's permissions and scopes.

## How it fits

```text
AI client (Claude Desktop, VS Code, CI job)
        │  JSON-RPC over HTTP, Bearer access token
        ▼
MCP endpoint  /tenants/<tenant>/organizations/<org>/mcp
  ├─ tokenGuard → tenantGuard → orgGuard
  ├─ tools/list: all routes carrying xMcpTool
  └─ tools/call: scope check, input validation, in-process route execution
        │
        ▼
module route (guards, rate limiters, and handler, identical to REST)
```

The reverse proxy routes `/mcp/*` to this service (`pnpm dev` starts it beside the API). It mounts module routes for in-process tool execution but exposes only the MCP endpoint externally.

## Discovery and tokens

The endpoint accepts **only OAuth access tokens**. Sessions and API keys are rejected so every call traces to user consent or a service account's `client_credentials` grant.

| Request | Response |
| --- | --- |
| Protected-resource metadata (`…/mcp/.well-known/oauth-protected-resource` or RFC 9728 root path) | Resource ID, authorization server URL, and default read scopes |
| Missing, invalid, or wrong-tenant/org token (or API key) | `401` with `WWW-Authenticate` pointing to metadata (`invalid_token` on bad proof) |
| `tools/call` outside token scopes | `403` with `WWW-Authenticate` challenge and JSON-RPC error specifying the missing scope |

A `403` step-up challenge lists **only** the missing scope, never the token's existing scopes. Clients must request both existing and new scopes when re-authorizing.

## MCP tools are routes

Opt any organization JSON route into MCP via `xMcpTool` in its `xRoute` config (published in OpenAPI as `x-mcp-tool`):

```ts
xMcpTool: { entity: 'attachment' },
```

Guards must accept access tokens (cookie-only routes fail at module load). Tool definitions are derived automatically from the route:

| Tool field | Derived from |
| --- | --- |
| `name` | Route `operationId` (its key in `createXRoutes` unless overridden) |
| `title`, `description` | Route `summary` and `description` (read by models; English only, not translated) |
| `inputSchema` | Path params (minus resolved tenant/org), query, and request body |
| Scope (`_meta.scope`) | `GET` → `<entity>:read`; any other method → `<entity>:write` |
| `annotations` | `GET` marked read-only; other methods marked destructive so clients prompt first |

- **`tools/list` shows all tools** even when the current token lacks their scope; clients use the list to discover which scopes to step up to.
- **Results and errors:** Route JSON responses return as both `text` and `structuredContent`. Validation, permission, and domain errors return as structured tool results the model can act on; unknown tool names return JSON-RPC `invalid-params`; 5xx internals are redacted.

## Transport and constraints

- **Streamable HTTP (JSON-RPC 2.0):** `POST` only (`GET`/`DELETE` rejected), batches accepted, same-origin enforced for browser requests, requires protocol revisions starting with `initialize` (unknown version headers rejected). No server-initiated streams, MCP sessions, resources, or prompts yet.
- **Requires OAuth (`services.oauth`):** Without it, no access tokens can be issued and all calls return `401`.
- **Rate limits:** Tool calls spend both the underlying route's limiters and the MCP endpoint's per-account limiter.
