<!-- review:unreviewed -->
# Enforcement

This page explains where a decision of the [permission engine](../PERMISSIONS.md) is enforced: the guards ahead of a handler, a single row, a list, the stream and the Yjs relay.

### TL;DR

Guards prove who acts and where, and never consult the policy matrix. A handler then asks the permission engine about
one row, or takes its read grants and writes them as SQL for a list. The stream and the Yjs relay ask the same engine:
a row is decided alike on every path.

## Enforcement points

| Path | Guard or helper | What it checks | On failure |
| --- | --- | --- | --- |
| Guard chain | [Guards](#guards) | Who acts, and whether they are in the tenant and the organization. Never consults the policy matrix. | 4xx before the handler ([Refusals](./REFUSALS.md)) |
| Single row | `getValidProduct`, `getValidChannel` | Loads the row, checks it is in the request's tenant and organization, runs the permission engine | 404 for a row the caller may not read, 403 for a denied action on one it reads |
| Create and move | `resolveRowHome` | No row exists in the home yet. The read of the home channel is checked for the caller's actor, without an API key's access scopes, and the create check runs on the row as placed there | 404 for a home the caller may not read, 403 for a denied create in one it reads |
| Bulk | `splitByPermission` | The single-row checks for every id | Refused ids listed, a row a batch update's write refuses with 403 among them. 403 only when nothing is allowed |
| Product list | `listedProductsWhere`, `ownDraftsWhere` | The engine's read grants as SQL, inside the request's tenant and organization ([Read grants for a list](#read-grants-for-a-list)). Never loads rows to filter them | An empty list |
| Channel list | `readableChannelsWhere` | The engine's read grants as SQL, inside the request's tenant where it has one, published or a draft the caller reads | An empty list |
| SSE dispatch | `accessDecisions` | One `checkAccessPerActor` per change or signal over the organization's subscribers | No frame. A change sent too wide leaks data because announced rows are fetchable |
| Catchup lanes | `laneStatus` | May the caller see an organization's frontier of a type | `opaque` or `forbidden` |

The Yjs relay decides an edit with the same engine, in its own process and without a call to the API. When a socket opens, it reads the row and the user's memberships in one tenant transaction and asks `checkAccess` for `update`. When an actor loses access during the session, the Yjs token route refuses the socket's next renewal, the socket closes within 90 seconds, and a reconnect is authorized again.

A channel's total and newest-post times of a type reach only a reader who reads every row of that type below the channel, whoever wrote it: an organization-wide read, or a grant at the channel or above it that reaches every row below it, with no row condition. Any other reader gets the counts without that type. Counters hold every existing, published row.

A members list counts, per member, the rows the reader can list: its numbers are the reader's view of a member, never a total. How many channels of a type a member is in follows the channel rule, and takes a read of all the people below the channel too.

An aggregate your app counts in its own query filters by `listedProductsWhere` or follows the channel rule, or it counts rows a reader cannot list.

## Guards

You list a route's guards in `xGuard`, and they run in that order before the handler. The first proves who acts, or is `publicGuard` on a route anyone may call: a chain with neither is refused when its module loads. The next ones check that the actor is in the tenant and the organization the URL names.

Organization content runs behind `[userGuard, tenantGuard, orgGuard]`. Where an API key or access token may call, `actorGuard` takes the place of `userGuard`. The user's account runs behind `[userGuard]` alone. A handler reads only what its guards set: one that reads the organization behind `[userGuard]` alone fails the typecheck.

| Guard | Admits | Refuses with |
| --- | --- | --- |
| `publicGuard` | Anyone, with no actor | Nothing |
| `userGuard` | A session cookie: the signed-in user. The actor's bindings leave out a tenant whose sign-in methods refuse the session | 401 |
| `machineGuard` | An API key or an access token other than an installed LTI tool's, masked by its scopes, never a system admin | 401; 403 from a browser origin |
| `tokenGuard` | An access token other than an installed LTI tool's, for the MCP face | 401 |
| `ltiToolGuard` | An installed LTI tool's access token alone, with the binding its tab that opens implies in exactly the channel in the path ([LTI](../LTI.md#serving-members)) | 401 |
| `actorGuard` | Any of the three proofs | 401, 403 |
| `tenantGuard` | An actor with a foothold in the URL's tenant, a service account only in its tenant. Applies the tenant's sign-in methods | 403 `forbidden`, `sso_required` |
| `orgGuard` | The URL's organization in the tenant `tenantGuard` admitted to, for an actor bound to it or to a channel below it | 404 |
| `stepUpGuard`, `stepUpCodeGuard`, `stepUpEnrollGuard`, `stepUpFactorGuard` | A session that recently proved its user again, as much as the route asks | 403 `step_up_required` |
| `sysAdminGuard` | A system admin from an allowed IP address, on a session that proved a second factor, recently for a write | 403 `no_sysadmin`, `step_up_required` |

## Read grants for a list

A list cannot load every row to ask the engine about each one. It asks a second question, **what does this access read?**, and the engine answers with read grants, as data. The backend writes them as SQL, which admits the rows the single-row check admits and decides nothing of its own.

`readGrants(access, type, organizationId)` answers the read grants of an access on a product type or `user` inside one organization:

- **A member or service account:** a grant for each role it holds there whose read cell is not `0`.
- **An API key or access token:** none on a type whose `<type>:read` its access scopes leave out.
- **A visitor:** none, since it holds no bindings.

A grant carries everything a list needs, and the single-row check reads the same fields:

- **Channel type and ids:** the channels of one type the role is held in.
- **Row condition:** optional, such as `own`, matched against the row's columns.
- **`notIn`:** the channel types below the grant's channel that the row must lie in none of, which keeps the grant to the rows homed at its channel. A role the hierarchy elevates leaves it empty.

The backend asks the grants two plain questions. Without a grant the access reads no row, and `readsWholeChannel(grants, idAt)` asks whether it reads every row at or below a channel, as a total or a newest activity time of the type needs.

For a channel list, `channelReadGrants(access, type)` answers the read grants across organizations. For a type with drafts it also answers the grants that show a draft channel: a role held on it, and whoever may update it.

Rows are loaded through readable-rows filters, one named function each. Each product filter holds the request's tenant and organization and the caller's grants:

| Function | Table | What it holds | Used by |
| --- | --- | --- | --- |
| `listedProductsWhere(ctx, table)` | Product | The published rows | A list, a count, a search and a range fetch |
| `ownDraftsWhere(ctx, table)` | Product | The caller's own drafts among the same rows, which no list holds | A drafts tab |
| `readableChannelsWhere(ctx, table)` | Channel | The request's tenant where it has one, the grants, and published channels or the drafts the caller reads: what `getValidChannel` admits | A channel list |

Your app narrows a readable-rows filter with conditions of its own, joined with `and`: a search, a channel filter, an author. Two readable-rows filters joined with `or` return what both hold, as marking rows seen joins the listed rows and the caller's drafts. A condition of your own joined with `or` lets rows past the grants. Your app never writes grants as SQL: that translation (`grantsWhere`) stays inside `permissions/`, and a lint rule refuses it elsewhere.

In development and tests, a list page of entity rows answers 500 when its request loaded them through none of these functions.
