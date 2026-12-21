<!-- review:unreviewed -->
# Enforcement

This page explains where [permission engine](../PERMISSIONS.md) decisions are enforced: route guards, single-row lookups, list filters, SSE streams, and the Yjs relay.

### TL;DR

Guards authenticate the actor and verify tenant and organization membership without consulting the policy matrix. Handlers then call the permission engine for single rows, or compile its read grants into SQL for list queries. SSE dispatch and the Yjs relay run the same engine for identical decisions on every path.

## Enforcement points

| Path | Guard or helper | What it checks | On failure |
| --- | --- | --- | --- |
| Guard chain | [Guards](#guards) | Actor identity and tenant/organization access. Never consults the policy matrix. | 4xx before handler ([Refusals](./REFUSALS.md)) |
| Single row | `getValidProduct`, `getValidChannel` | Loads the row, verifies tenant and organization, runs the permission engine | 404 if unreadable, 403 if action is denied on a readable row |
| Create and move | `resolveRowHome` | Checks `read` on the home channel for the actor (ignoring API key access scopes), then checks `create` on the row placed there | 404 if home is unreadable, 403 if create is denied |
| Bulk | `splitByPermission` | Runs single-row checks for every ID | Returns rejected IDs (including rows rejected with 403 on batch update); 403 only when nothing is allowed |
| Product list | `listedProductsWhere`, `ownDraftsWhere` | Compiles read grants to SQL inside the request's tenant and organization ([Read grants for a list](#read-grants-for-a-list)). Never filters rows in memory. | Empty list |
| Channel list | `readableChannelsWhere` | Compiles read grants to SQL (scoped to the tenant when present) for published channels and readable drafts | Empty list |
| SSE dispatch | `accessDecisions` | Runs `checkAccessPerActor` per change or signal over organization subscribers | No frame sent (over-broad delivery leaks data because announced rows are fetchable) |
| Catchup lanes | `laneStatus` | Checks whether the caller can track an organization's frontier for a product type | `opaque` or `forbidden` |

The Yjs relay runs the same permission engine in-process without calling the API. On WebSocket upgrade, it loads the row and user memberships in one tenant transaction and checks `update` via `checkAccess`. If access is revoked mid-session, the Yjs token route rejects the next renewal, closing the socket within 90 seconds; reconnecting re-runs authorization.

Channel totals and latest-activity timestamps for a product type are exposed only to callers who can read every published row of that type under the channel (an unconditional grant at or above the channel, or org-wide read). Other callers receive counts without that type. Counters include all existing, published rows.

Per-member row counts reflect only rows the caller can list, never global totals. Counting a member's channels follows the whole-channel rule and also requires reading all users under that channel. Any custom aggregate query in your app must filter with `listedProductsWhere` or enforce the whole-channel rule to avoid counting unreadable rows.

## Guards

Routes declare middleware guards in `xGuard`, executed in order before the handler. Every route must start with an actor guard or `publicGuard` (missing both fails at module load), followed by tenant and organization guards as needed.

Organization routes run behind `[userGuard, tenantGuard, orgGuard]`, substituting `actorGuard` for `userGuard` when API keys or access tokens are accepted. Account routes run behind `[userGuard]` alone. TypeScript enforces that handlers only read context variables provided by their declared guards.

| Guard | Admits | Rejects with |
| --- | --- | --- |
| `publicGuard` | Anyone, with no actor | Nothing |
| `userGuard` | Session cookie for a signed-in user. Omits bindings for tenants whose sign-in methods reject the session. | 401 |
| `machineGuard` | API key or non-LTI access token, masked by its access scopes; never a system admin | 401; 403 from a browser `Origin` |
| `tokenGuard` | Non-LTI access token, for the MCP endpoint | 401 |
| `ltiToolGuard` | Installed LTI tool access token, with the dynamic binding implied by its enabled LTI tab on the path's channel ([LTI](../LTI.md#serving-members)) | 401 |
| `actorGuard` | Any of the three proofs (session, API key, or access token) | 401, 403 |
| `tenantGuard` | Actor bound in the URL's tenant (service accounts only in their own tenant). Enforces tenant sign-in methods. | 403 `forbidden`, `sso_required` |
| `orgGuard` | URL's organization inside the admitted tenant, for actors bound to it or a nested channel | 404 |
| `stepUpGuard`, `stepUpCodeGuard`, `stepUpEnrollGuard`, `stepUpFactorGuard` | Session with recent proof of presence matching the route's required strength | 403 `step_up_required` |
| `sysAdminGuard` | System admin from an allowlisted IP address on a session with a verified second factor (recent for writes) | 403 `no_sysadmin`, `step_up_required` |

## Read grants for a list

List endpoints cannot load every row into memory to run single-row checks. Instead, they request read grants as data from the engine, and the backend compiles them into SQL matching the single-row decision.

`readGrants(access, type, organizationId)` returns read grants for a product type or `user` within one organization:

- **Member or service account:** One grant per held channel role whose `read` cell is non-zero.
- **API key or access token:** Empty if access scopes omit `<type>:read`.
- **Visitor:** Empty (visitors hold no bindings).

Each grant carries the same fields evaluated by single-row checks:

- **Channel type and IDs:** Channels of one type where the role is held.
- **Row condition:** Optional condition (such as `'own'`) matched against row columns.
- **`notIn`:** Nested channel types the row must not belong to, limiting non-elevated grants to rows homed at the grant's channel (empty for elevated roles).

Empty grants return zero rows. `readsWholeChannel(grants, idAt)` checks whether the caller reads every row at or under a channel (used for totals and latest-activity timestamps). For channel lists, `channelReadGrants(access, type)` returns grants across organizations plus draft-channel grants (members and editors).

List handlers load rows through readable-rows SQL filters, each scoping to the request's tenant, organization, and grants:

| Function | Table | What it includes | Used by |
| --- | --- | --- | --- |
| `listedProductsWhere(ctx, table)` | Product | Published rows readable by the caller | Lists, counts, search, and range fetches |
| `ownDraftsWhere(ctx, table)` | Product | Caller's own drafts among those rows (excluded from regular lists) | Drafts views |
| `readableChannelsWhere(ctx, table)` | Channel | Published channels and readable drafts (tenant-scoped when present), matching `getValidChannel` | Channel lists |

Apps narrow a readable-rows filter with `and` (search, channel, or author filters). Joining two readable-rows filters with `or` returns their union (for example, marking listed rows and own drafts seen). Never join a custom condition with `or`, as it bypasses permission grants. SQL translation (`grantsWhere`) stays private inside `permissions/` and is blocked elsewhere by lint.

In development and tests, any list endpoint returning entity rows without calling one of these filters fails with HTTP 500.
