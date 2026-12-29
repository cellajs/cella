<!-- review:reviewed -->
# Enforcement

This page explains where [permission engine](../PERMISSIONS.md) decisions are enforced and how.

### TL;DR

Guards authenticate the actor and verify tenant and organization access without consulting the policy matrix. Handlers call the permission engine for single rows, or compile read grants into SQL for lists. SSE dispatch runs the same engine, the Yjs relay trusts API-signed tokens, and every rejected request returns a consistent error response that hides unreadable IDs.

## Enforcement points

| Path | Guard or helper | What it checks | On failure |
| --- | --- | --- | --- |
| Guard chain | [Guards](#guards) | Actor identity and tenant/organization access; never consults the policy matrix | 4xx before handler ([Error responses](#error-responses)) |
| Single row | `getValidProduct`, `getValidChannel` | Loads row, verifies tenant and organization, runs permission engine | 404 if unreadable; 403 if action denied on readable row |
| Create and move | `resolveRowHome` | Checks `read` on the home channel (ignoring API key scopes), then `create` there | 404 if home unreadable; 403 if create denied |
| Bulk | `splitByPermission` | Runs single-row checks for every ID | Returns rejected IDs; 403 only when nothing is allowed |
| Product list | `listedProductsWhere`, `ownDraftsWhere` | Compiles read grants to SQL in the request's tenant and org (never filters in memory) | Empty list |
| Channel list | `readableChannelsWhere` | Compiles read grants to SQL (tenant-scoped when present) for published and readable draft channels | Empty list |
| SSE dispatch | `checkAccessPerActor` | Read per change or signal over org subscribers | No frame sent (avoids leaking fetchable IDs) |
| Catchup lanes | `readGrants` | Checks whether caller holds a read grant on a product type in the organization | Lane left out of the response |

The Yjs token route checks `update` on the row, and the relay trusts the signed claims (revoked access closes the socket within 90 s on token renewal; see [Revocation](../authentication/SESSIONS.md#revocation)).

Channel totals and latest-activity timestamps for a product type are exposed only to callers who satisfy `readsWholeChannel` (an unconditional grant at or above the channel). Per-member counts reflect only rows the caller can list (counting a member's channels also requires reading all users under that channel). Any custom aggregate query must filter with `listedProductsWhere` or enforce the whole-channel rule.

## Guards

Routes declare middleware guards in `xGuard`, executed in order before the handler. Every route must start with an actor guard or `publicGuard` (missing both fails at load). Organization routes use `[userGuard, tenantGuard, orgGuard]` (or `actorGuard` when machine tokens are accepted); account routes use `[userGuard]`. TypeScript restricts handlers to context variables provided by their guards.

| Guard | Admits | Rejects with |
| --- | --- | --- |
| `publicGuard` | Anyone, with no actor | Nothing |
| `userGuard` | Session cookie; omits bindings for tenants whose sign-in rules reject the session | 401 |
| `machineGuard` | API key or non-LTI access token, masked by scopes; never a system admin | 401; 403 from a browser `Origin` |
| `tokenGuard` | Non-LTI access token, for the MCP endpoint | 401 |
| `ltiToolGuard` | Installed LTI tool access token with its dynamic tab channel binding ([LTI](../LTI.md#serving-members)) | 401 |
| `actorGuard` | Any of session, API key, or access token | 401, 403 |
| `tenantGuard` | Actor bound in the URL's organization (service accounts only in their own); enforces tenant sign-in rules | 403 `forbidden`, `sso_required` |
| `orgGuard` | The organization of the admitted tenant, loaded with its archived channels | 404 |
| `stepUpGuard`, `stepUpCodeGuard`, `stepUpEnrollGuard`, `stepUpFactorGuard` | Session with recent proof of presence matching required strength | 403 `step_up_required` |
| `sysAdminGuard` | System admin from allowlisted IP with verified second factor (recent for writes) | 403 `no_sysadmin`, `step_up_required` |

## Read grants for a list

List endpoints request read grants as data from `readGrants(access, type, organizationId)` (or `channelReadGrants` for channels) and compile them into SQL matching single-row decisions:

- **Grants:** One per held channel role with a non-zero `read` cell (empty for visitors or scoped tokens missing `<type>:read`). Each grant carries channel type and IDs, optional row condition (`'own'`), and `notIn` (excluding nested channels for non-elevated roles).
- **SQL helpers:** Handlers load rows through `listedProductsWhere(ctx, table)` (published rows), `ownDraftsWhere(ctx, table)` (caller's drafts), or `readableChannelsWhere(ctx, table)` (published channels and readable drafts).

Apps narrow a readable-rows filter with `and`, and may join two readable-rows filters with `or` (for example, listed rows plus own drafts). **Never join a custom condition with `or`**, because it bypasses permission grants. SQL translation (`grantsWhere`) stays private inside `permissions/` (enforced by lint), and in development and tests any entity list returning rows without calling a readable-rows helper fails with HTTP 500.

## Error responses

Caller-triggered rejections log at `warn` or `info` with no log ID (`error` is reserved for application faults). Extra fields beside an error type (`resource`, `entityType`, `reason`, `scope`, `role`) appear as top-level properties in the RFC 9457 error body.

| Situation | Response | Why |
| --- | --- | --- |
| Organization in the URL is missing, not bound to the actor, or not the API key's organization, or its tenant is inactive | `403` `forbidden`, `resource: 'tenant'` | One uniform response states "not yours" and confirms no ID |
| Unreadable or missing resource inside an organization (channel, product, home channel in list/create, invitation), or the organization itself for a bound actor who cannot read it | `404` `not_found`, `entityType` | Returning 403 would confirm the ID exists (tokens missing a secondary entity scope also get 404, except on create's home channel) |
| Denied action on a readable row, denied create in a readable home, or bulk call where nothing is allowed | `403` `forbidden`, `entityType` | Caller can already read the target |
| API key or access token lacks all scopes declared by the route | `403` `forbidden`, `reason: 'insufficient_scope'`, `scope` | Runs before loading any row; confirms no ID; an access token also gets a step-up challenge |
| Channel members, invitation list, or invite request without `user` read at that channel | `403` `forbidden`, `entityType: 'user'` | Caller can read the channel; identifies the unreadable entity type |
| Write inside or targeting an archived channel | `403` `channel_archived`, `entityType` | Identifies the blocking archive state |
| Assigning a higher role, or acting on a higher-ranked member or service account | `403` `forbidden`, `reason: 'role_exceeds_actor'`, `role` | Identifies the disallowed role |
| Disallowed list option (such as filtering by another user's role) | `403` `forbidden`, `reason` | Rejected rather than silently dropped |
| Another user the caller cannot see (missing or unseen) | `403` `forbidden`, `entityType: 'user'` | Hides whether the account exists |
| Slug already used: an organization slug by any organization, a channel slug by the same channel type in the organization | `slug_exists` on create/rename; slug check returns `200 { available }` | An organization slug is unique across tenants: it is the organization's name in the URL. A signed-in user can learn that a slug is held, never by which organization. Channel slugs below it are unique per organization only, avoiding cross-tenant disclosure |

For sign-in, token, quota, and step-up errors, see [Authentication](../AUTHENTICATION.md#error-responses).
