<!-- review:reviewed -->
# Interoperability

This page explains how external software integrates with your app via [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0), [OAuth 2.1](https://oauth.net/2.1/), [MCP](https://modelcontextprotocol.io), [LTI 1.3](https://www.1edtech.org/standards/lti).

### TL;DR

External systems call your app using standard REST, OAuth 2.1, MCP, and LTI protocols. Every caller is an **actor** (a user or service account) evaluated by the same permission engine, with **access scopes** narrowing what machine credentials can reach.

## Service accounts

Every request acts as a row in `actors`: either a **user** (including [anonymous users](./authentication/SESSIONS.md#anonymous-sessions); see [Authentication](./AUTHENTICATION.md) for human sign-in) or a **service account**. Because every row's writer reference embeds an `ActorRef`, a service account that writes is disabled, never deleted.

A **service account** lets software act inside one tenant with role bindings like a regular member. Creating an API key in organization settings creates a matching service account (requires `update` on the organization). An API key stays valid only while its creator retains permission to create it: if they leave or are demoted, it stops working until remaining admins roll it.

## Authorization

Machine-accessible routes accept an **API key** or an **access token**, evaluated against the actor's role bindings, narrowed by scopes, and capped by tenant quotas. Account-security routes never accept machine credentials and require a recent interactive session. Missing or invalid credentials return `401` with a `WWW-Authenticate` challenge pointing to the tenant's metadata. While the signing keys cannot be read, an access token gets `503` with `Retry-After`, never `invalid_token`.

### API keys

API keys authenticate service accounts and are shown once at creation (only the hash is stored). Send them via `Authorization: Bearer <key>` or `x-api-key`. Keys are bound to their organization's URLs, reject requests carrying a browser `Origin` header (server-to-server only), and support expiration, revocation, and zero-downtime rotation with an overlap window.

### Access tokens

The built-in [OAuth service](./OAUTH.md) (`/oauth`) issues single-tenant RS256 JWT access tokens for consented users, service accounts (`client_credentials`), and installed LTI tools (signed assertions). Tokens never cross tenants or endpoints: an API token works on the organization's REST routes, an MCP token on its MCP endpoint, whose tools run REST routes in process, and an LTI tool token on LTI tool routes. Revocations and membership changes take effect on the next request.

### Access scopes

Every policy-controlled entity type has `<type>:read` and `<type>:write` (`write` implies `read`), narrowing the actor's role bindings in every permission check ([Permissions](./PERMISSIONS.md#the-access-presented)):

- **Narrowing only & fail-closed:** Scopes only restrict existing role grants; unknown scopes fail closed. `member:read` is available only to installed LTI tools (keys/tokens without it cannot read users or member counts).
- **`scopes: 'all'` snapshot:** Only interactive sessions are unmasked. Issuing a key with `scopes: 'all'` snapshots all scopes existing at issue time (entity types added later require a new key). Rolled keys inherit their predecessor's scopes and expiry.
- **Insufficient scope errors:** REST and MCP return `403` with the required `scope`; an access token also gets a step-up `WWW-Authenticate` challenge.

Tenant quotas cap active service accounts and API keys. Machine calls pass per-actor burst limits and optional hourly points budgets (apps acting on a user's consent spend that user's budget; see [Rate limits](./AUTHENTICATION.md#rate-limits)).

## APIs and integrations

### The REST API

The frontend uses the same OpenAPI 3.1 REST API documented in `/docs/schemas`. Four conventions apply across endpoints:

- **Concurrency (`ETag`):** Single channels and products return a strong `ETag`. Sending `If-Match` on writes rejects stale edits with `412 precondition_failed` (no-op writes keep the tag; batches do not use `If-Match`). `GET` with `If-None-Match` returns `304`.
- **Paging:** List endpoints return an opaque `nextPageToken` bound to the query (`pageToken` on subsequent requests; tampered tokens return `invalid_page_token`).
- **Mirroring:** Product range fetches (`afterSeq` / `untilSeq`) stream changes in commit order with tombstones for deletions ([Sync engine](./SYNC_ENGINE.md#selective-sync)). Initial mirrors start at `afterSeq=-9007199254740991` to include unsequenced rows; absences longer than the activity window require a full refetch.
- **Updates & idempotency:** `PATCH` follows JSON Merge Patch for channels and field operations for products. Product creates accept client-generated UUID v7 IDs for idempotent retries; server-created resources (tenants, service accounts, API keys, connections, LTI resource links) omit IDs and are never queued offline.

Breaking field changes ship only in releases marked breaking in the changelog; the API serves only the current OpenAPI shape.

### MCP and LTI

- **MCP ([MCP](./MCP.md)):** Each organization exposes an MCP endpoint that accepts only OAuth access tokens and turns opted-in routes (`xMcpTool`) into AI tools.
- **LTI 1.3 ([LTI](./LTI.md)):** Your app acts as both an LTI platform (framing approved external tools as channel tabs via a scoped service account) and an LTI tool (running embedded inside learning platforms, with a dedicated service account per platform connection for member imports).

## Links and shares

Every product row receives an immutable `linkCode` at creation, exposed at `/+{linkCode}` (an optional trailing label like `/a7` is display-only and ignored). For row-level share rules and `~share`/`~unshare` permissions, see [Row conditions](./PERMISSIONS.md#row-conditions).

- **Open Graph unfurling:** While shared, `/+{linkCode}` serves Open Graph metadata (title, description, image) from the module's `visitorHandlers` view and redirects browsers to the app's share page with the code in the URL fragment.
- **Visitor access:** The share page fetches the visitor view using the link code and signs only the row's own files (a row ID without its code opens nothing, and a user session does not widen a visitor view). Unrecognized or unshared codes return a single redirect to the app so signed-in readers can open the row and visitors land on sign-in.
- **Signed file expiry:** File URLs signed under a share live at most 15 minutes (and never past the share's end date). URLs signed just before `~unshare` or deletion remain valid until they expire.

### Browser URLs

The first character of the first path segment decides what a browser URL opens: `@` an organization, `+` a short link, and a letter or digit an app page or a service path. An organization slug cannot collide with an app page, and an app adds pages without reserving slugs.

| URL | Opens |
| --- | --- |
| `/@{organizationSlug}/...` | An organization and everything below it. Organization slugs are unique across tenants |
| `/+{linkCode}` | A product row's short link |
| `/share/{entityType}#code={linkCode}` | The share page of a shared row. The link code stays in the URL fragment, which the browser sends to no server |
| Any other path | An app page (such as `/home`) or a service path (such as `/api`) |

A bare `/acme/...` redirects to `/@acme/...` unless an app page starts with that segment, which keeps hand-written URLs working.
