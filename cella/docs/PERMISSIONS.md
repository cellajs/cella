<!-- review:unreviewed -->
# Permissions

This page explains Cella's contextual RBAC: how the permission engine answers **may this actor perform this action on this row?** in every route, list, stream and control.

### TL;DR

**Every check presents an access, consults the policy matrix and returns a permission.** The permission
engine combines the user's memberships, the rules you configure for their roles, and values on the
row. Roles are assigned on containers such as organizations, and content inside uses those roles.
Creator-only rules compare the user with the row's `createdBy` value.

**The engine decides, and it runs no query.** It decides one row from the values it is handed. A
list asks it what an access reads, gets grants back as data, and the backend writes them as SQL.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Channel** | Holds roles and memberships. `organization` is the fixed spine every channel nests under. |
| **Product** | Holds no roles and inherits from the channels above it. Must have a channel parent. |
| **Home** | The channel a product row lives in: its deepest non-null channel ancestor. |
| **Membership** | A user's role on one channel. |
| **Grant** | What a role gives for one action on the rows of an entity type, in the channels it is held in: every row there, or those a row condition matches. |
| **Elevated role** | A role whose grants on products and people also reach the rows homed below its channel. |
| **Actor** | Who acts: a user or a service account. |
| **Binding** | A role on a channel, whoever holds it: a membership for a user, a stored binding for a service account. |
| **Row to check** | What is acted on: entity type, optional id, its ancestor channel ids, optionally the row's fields. |
| **Policy cell** | `0` denies, `1` allows, and a row-condition name such as `'own'` allows on qualifying rows. |
| **Action** | `create`, `read`, `update`, `delete`. |
| **Access scope** | The mask an API key or access token puts over its actor's bindings. |
| **Bound row** | A product row that is part of one host row of another product type, declared as a product binding. |

## Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                           Permission decision flow                           │
├──────────────────────────────────────────────────────────────────────────────┤
│  Config, validated once at boot                                              │
│  ┌───────────────────────────────┐  ┌─────────────────────────────────────┐  │
│  │ hierarchy-config.ts           │  │ permissions-config.ts               │  │
│  │   kinds, ancestor chains,     │  │   policy matrix: entity × channel   │  │
│  │   roles, elevated roles       │  │   × role → 0 | 1 | 'own'            │  │
│  │                               │  │   visitor view per product type     │  │
│  └──────────────┬────────────────┘  └────────────────┬────────────────────┘  │
│                 │                                    │                       │
│                 └────────────────┬───────────────────┘                       │
│                                  ▼                                           │
│      ┌──────────────────────────────────────────────────────────┐            │
│      │      Permission engine: shared/, tier-neutral, ORM-free  │            │
│      │                                                          │            │
│      │  1. order channels   most-specific → organization        │            │
│      │  2. memberships      policy cell per (channelType, role) │            │
│      │       1           → grant                                │            │
│      │       condition   → grant on the rows it matches         │            │
│      │       0           → nothing                              │            │
│      │  3. one row?         bound row, draft, grants, share     │            │
│      │                      → `can` per action                  │            │
│      │  4. a list?          the read grants, returned as data   │            │
│      └───┬───────────┬────────────────┬────────────────┬────────┘            │
│          │           │                │                │                     │
│   ┌──────▼─────┐ ┌───▼──────────┐ ┌───▼───────────┐ ┌──▼─────────────┐       │
│   │ Backend    │ │ SSE dispatch │ │ Yjs relay     │ │ Frontend       │       │
│   │ routes     │ │              │ │               │ │                │       │
│   │ single row │ │ per change,  │ │ WS upgrade,   │ │ `useCan` per   │       │
│   │ + grants   │ │ every        │ │ no backend    │ │ control, over  │       │
│   │ as SQL for │ │ subscriber   │ │ round-trip    │ │ memberships    │       │
│   │ lists      │ │ at once      │ │               │ │ (never trusted)│       │
│   └────────────┘ └──────────────┘ └───────────────┘ └────────────────┘       │
└──────────────────────────────────────────────────────────────────────────────┘
```

The permission engine **decides, and runs no query**: callers hand in the bindings and the row data a decision needs. That lets the same code run in the API, the Yjs relay and the browser.

## The access presented

Every check takes an `Access`: the actor with its bindings and scopes, or a visitor. Handlers get it from `accessFrom(ctx)`, never by hand.

- **Session:** unmasked.
- **API key or access token:** every decision narrows to its scopes.
- **People:** an API key or access token reads them only with `user:read`, which a key issued with `all` holds.

A revocation reaches each holder of access within a known bound. The process that writes it drops what it changed from its caches at the commit; another process keeps an entry until it expires. Managing members counts a change at once: an invite, a role change, a removal and withdrawing or resending an invitation take the actor's roles as stored when they write, and an accept takes its sender's.

| What a removed or revoked holder keeps | At most | Ended by |
| --- | --- | --- |
| REST after a membership, session or user change | At the commit in the writing process, at the CDC report in the API process, 10 s in another | `invalidateCache.user`, `revokeSessions` |
| System power on REST after the role or the account's last factor goes | The role as the row above. The factor is read at each request, and a write needs it proven in the last 10 minutes | `invalidateCache.user`, `systemRoleStepUpMethods` |
| REST after a change of a tenant's status or sign-in methods | At the write in its process, 10 s in another | `invalidateCache.tenant` |
| REST in an archived channel | At the archive in its process, 10 s in another | `invalidateCache.org` |
| An organization row | 60 s in another process. No decision reads a field of it beyond its existence | `invalidateCache.org` |
| An API key | At the revoke in its process, 10 s in another, and 10 s after its creator's membership change | `invalidateCache.serviceAccount` |
| A session after its connection leaves active, until a re-enable | 10 s | `readSession` |
| An access token, a JWT of an hour | The consent it was issued under is read at each use, and a verdict on it kept 15 s in another process | `invalidateCache.grant` |
| A stream after a membership delete | At the commit. Another membership write at the CDC report | `updateStreamMemberships` |
| A stream after a session revoke or expiry | At the revoke in its process, else 60 s | `closeStreams`, `recheckStreamSessions` |
| A stream after a write of a tenant's status or sign-in methods, or a demo's end | At the write in its process, else 60 s | `closeOrganizationStreams`, `recheckStreamSessions` |
| A Yjs socket | 90 s after the Yjs token route last signed it a Yjs token. What was typed meanwhile is materialized under the newest editor who may still update the row | `authorizeYjsEditor`, the relay's `renewToken` |
| A member's signed file URL | 2 h. It names bytes its holder could fetch when it was signed | `getSignedUrlFromKey` |
| A file URL signed under a share | 15 min, never past the share's end | `presignSharedFilesOp` |
| A share code | Until `~unshare` or the share's end date | `unshareProductOp`, `shareIsActive` |
| An export bundle's download URL | 5 min, and none is signed past the bundle's `expiresAt` | `downloadBundleOp` |
| An upload signature | 15 min | `signedUploadParams` |

## The policy consulted

You declare the channels, their roles and the products inside them in **`shared/config/hierarchy-config.ts`**, a fluent builder:

```ts
export const roles = createRoleRegistry(["admin", "member"] as const);

export const hierarchy = createEntityHierarchy(roles)
  .user()
  .organization({ roles: ["admin", "member"], elevated: ["admin"] })
  .product("attachment", { parent: "organization" })
  .build();
```

You declare what each role may do in **`shared/config/permissions-config.ts`**, the matrix:

```ts
export const { policyMatrix, visitorViews, accessScopes } = configurePermissions(
  appConfig.entityTypes,
  ({ entityType, channels }) => {
    switch (entityType) {
      case "organization":
        channels.organization.admin({ read: 1, update: 1, delete: 1 });
        channels.organization.member({ read: 1, update: 0, delete: 0 });
        break;
      case "attachment":
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.member({ create: 1, read: 1, update: "own", delete: "own" });
        break;
      case "user":
        channels.organization.admin({ read: 1 });
        channels.organization.member({ read: 1 });
        break;
    }
  },
);
```

You change the two files together: the matrix names the hierarchy's channels and roles. Each line such as `channels.organization.member(...)` is a row of the matrix: one role on one channel, with a cell per action. Policies only declare grants: omitted actions and missing rows deny.

A product row's **home** is the channel it lives in: the product's declared parent, or a channel above it when you declare the parent's id nullable in `nullableAncestors` and the row leaves it empty. Each membership is homed at its channel. A row changes home only through a `~move` custom method, decided like a create in the new home; an update never names a channel above the row, and a channel row never changes parent.

- **Self** rows, on the channel itself: what the channel's members may do to it.
- **Parent** rows, on an ancestor channel: what a parent's member may do to the child. Only they grant `create`, since nobody is a member of a channel that does not exist yet. Only an elevated role may hold `update` or `delete` there: managing a channel hands out every role of it.
- **Home** rows, the only kind a product has: what a role may do to the rows homed at its channel. `create` grants creating inside that channel.
- **People** (`user`) have home rows too. Only `read` may be granted, and it decides whom a role sees ([What members see](#what-members-see)).

Grants on products and people follow three rules:

- A role's grants reach only the rows homed at its channel.
- A role you declare `elevated` in the hierarchy reaches the rows homed at its channel and everything below it.
- No grant reaches rows homed above its channel.

A channel has no home: a grant above it counts in full for it.

Say your app makes projects the parent of attachments. An organization member then opens a project's attachments only through a role in that project, and an elevated organization admin opens them all.

A membership is written through a path its channel's managers allow, such as an invitation. The only derived membership is the organization's, which a membership in a channel below it brings along.

Such a row is `broughtAlong`, and ends in the commit that ends its holder's last membership below it, a channel's delete included. A membership given directly never ends this way, whatever its role.

A channel the menu nests under another takes only members of that parent, when its row names the parent. Invite a person to the parent first. Every way in refuses anyone else: an add, an accepted invitation, a channel's creation for its creator, a self-join and an LTI launch. An invite leaves such an address out and emails it nothing. Leaving the parent, or a removal from it, ends the memberships nested under it in the same commit.

A role change, an invitation of its holder to its channel and a launch from its channel's own LTI context make a brought-along row direct. A brought-along organization row that is the organization's last admin stays when it would end, and becomes direct.

You declare a channel's roles from most to least privileged, the elevated ones first, and that order is their rank. The configuration refuses to load when its cells contradict the rank: a later role may hold no channel or people cell an earlier one lacks, and the least role no cell of any type that another role lacks. The rank decides who may grant what:

- **No higher role:** nobody hands out a role above the one they hold on the channel.
- **No higher member:** nobody demotes or removes a member who holds a role above theirs.
- **Invitations:** checked when sent, and again at the accept for its sender, the last manager who sent it, resent it or invited its address again. A publish that sends it makes nobody its sender. Refused when the accept brings a membership above the channel, at a role above the sender's. Withdrawing or resending one is checked as handing out its role, and so is inviting its address again, which also gives it the role that invite names.
- **Lapsed invitations:** an invitation whose sender may no longer send it, judged by their stored roles, lapses: its accept answers as for a missing one, and the accept, the invitee's list and the resend from its link delete it. Removing a member deletes their open invitations in that channel and below.
- **Least role:** anyone may give the least-privileged role.
- **Dropped role:** a role the configuration no longer declares is given to nobody, and its holder or invitation counts as the least role to remove, withdraw or change.
- **Any role:** an elevated role above the channel.
- **Federations:** an LTI provisioning and an institution sign-in have no inviter to ask. The organization role they give is the highest at or below the one asked for that administers nothing: it is not elevated and holds no `update` or `delete` cell on its channel or one below. The backend does not start with `lti` or `sso` on while the organization's least role administers anything.
- **Service accounts:** the same rules hold for creating one, issuing or rolling its keys and re-enabling it.

You may name a `defaultRole` for a channel: the role the invite and API key forms preselect. Without it they preselect the least role. The server never reads it: a membership nobody picks a role for, such as an institution sign-in's, takes the least role, and the least role stays the one anyone may give.

## The permission returned

The **`checkAccess*` family** is what every tier calls:

```ts
checkAccess(access, action, row); // → PermissionResult: the request-path check
checkAccessPerRow(access, action, rows); // → Map of PermissionResult by row id: one actor, many rows (bulk splits)
checkAccessPerActor(accesses, action, row); // → boolean[]: many actors, one row (stream fan-out)
```

Each ancestor channel id of a row to check is **tri-state**:

- a channel id
- `null`: explicitly not under that ancestor
- `undefined`: a required id left out, which throws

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
| `listedProductsWhere(ctx, table)` | Product | The published rows bound to no host | A list, a count, a search and a range fetch |
| `ownDraftsWhere(ctx, table)` | Product | The caller's own drafts among the same rows, which no list holds | A drafts tab |
| `boundRowsWhere(ctx, type, hostId)` | Product | The published rows bound to one host, after the host's single-row check | A host's bound rows |
| `readableChannelsWhere(ctx, table)` | Channel | The request's tenant where it has one, the grants, and published channels or the drafts the caller reads: what `getValidChannel` admits | A channel list |

Your app narrows a readable-rows filter with conditions of its own, joined with `and`: a search, a channel filter, an author. Two readable-rows filters joined with `or` return what both hold, as marking rows seen joins the listed rows and the caller's drafts. A condition of your own joined with `or` lets rows past the grants. Your app never writes grants as SQL: that translation (`grantsWhere`) stays inside `permissions/`, and a lint rule refuses it elsewhere.

In development and tests, a list page of entity rows answers 500 when its request loaded them through none of these functions.

## Row conditions

Two mechanisms decide by the row's columns:

- **Row condition:** a name such as `'own'` in a policy cell grants only on matching rows, where a `1` grants on every row the role reaches.
- **Share:** widens only a visitor's `read`, to the one row whose share code the visitor presents.

The set is **closed** to `own` and `shared`: every rule must be evaluable from the row alone, by the engine wherever it runs and as a list's SQL. No cross-row or app-defined condition exists. A [bound row](#bound-rows) has no row condition: its host row's check replaces its own.

You declare a visitor view per product type with `visitorView()`, and its table spreads `shareColumns`: the migration's verify refuses one without the other. A share opens a published row to a visitor who presents its code, until the row is deleted or the share ends. A signed-in actor never reads through a share, and no list shows a visitor a shared row. Members see the row's `shared` field and its end; the code reaches no response, log, stream or mutation handler.

A member who may update the row shares it with `~share`, in a tenant whose kind shares with the public, and gets its link: a second share answers the same link and may move its end. Once its end has passed, sharing the row again makes a new link. `~unshare` ends the share, for whoever may update the row, the member who shared it and an organization admin. The type's list filters by `shared`.

The link unfurls in a chat with the title, description and image of the row's visitor view, the shape its module mounts with `visitorHandlers`, and sends a browser on to the share's page in the app. A label after the code, such as `/a7`, tells a person which row the link names: nothing checks it, and it opens nothing. Every link that opens nothing answers the same page, whatever the reason.

That page takes the code from its address's fragment, which no server receives, and shows the visitor view the type's frontend module registers. It fetches the row's visitor view with the code, and signs the row's own files: the row itself when it is an attachment, and the attachments that are part of it. A row id without its code opens nothing, and a session adds nothing to what a visitor reads.

A file URL signed under a share lives 15 minutes at most, and never past the share's end date. One signed just before `~unshare` or a delete opens its file until it expires.

Every product row also holds a link code, which the database draws when the row is created and nothing changes after. `/{linkCode}` is the short address of the row: its page is the same for every code, and the app opens the row only for a signed-in reader of it.

The two codes differ in length. A share code has 12 characters, is a secret and opens one row to a visitor. A link code has 10, shows in every response and opens nothing.

### Drafts

A row whose `publishedAt` is null is a draft, and the permission engine's draft rule holds for every check, list and stream alike. A product draft shows to its author alone, and no list holds one: a list holds the published rows (`listedProductsWhere`), and a drafts tab the caller's own (`ownDraftsWhere`).

Declare `drafts: true` on a product whose table spreads `publishedColumn`: the backend refuses to start when the two disagree, and the engine refuses a row of such a type passed without `publishedAt`.

A file uploaded into a draft row is a draft too, when its create says `draft`. It signs for its uploader alone and becomes readable when a write puts it in a published row: the row's publish, or a later edit of its description. Without that, a reader of the channel can open the files of a row they cannot see.

A channel starts as a draft only when you declare `drafts: { prepareRoles }` in its hierarchy entry and the create asks for one. It then shows to its members and to whoever may update it.

A draft channel's invitations wait for the publish. Those for its `prepareRoles` go out at once, so those people can set it up.

## Bound rows

A product binding in `appConfig.productBindings` makes one product type part of another, such as the comments under a hand-in that only its author and staff read. A bound row names its host row in the binding's `column`, and a row with that column null is no bound row.

Whoever may read a host row may read its bound rows, whatever the read cell of their type grants. Any other action needs that read and the bound type's cell.

The engine refuses a bound row asked about directly, and a row of a bound type whose data leaves the column out. `checkAccess`, `checkAccessPerRow` and `checkAccessPerActor` decide it, given the host row the caller loaded. A path that does not load the host refuses the row. A row to check without fields describes the rows of its type that are not bound, as a create button asks.

| Path | How it decides a bound row |
| --- | --- |
| Single row, bulk | `getValidProduct` and `splitByPermission` load the hosts (`findBoundHosts`) |
| Create | `requireCanCreate` takes the host the caller loaded. Without it the create is refused |
| List | Every readable-rows filter of a product leaves bound rows out. `boundRowsWhere` lists the rows bound to one host, after the host's single-row check |
| Files | The presign route signs a bound file for a reader of its host. Bundle exports refuse it, and so does a share link |
| Notifications | Each recipient is checked against the host. The host's touch notifies no one |
| Stream | No frame. The host's change tells its readers ([Bound rows](./SYNC_ENGINE.md#bound-rows)) |
| Collaborative editing | The Yjs relay refuses it |
| Interface | `useCan` reads the host row from the cache, and refuses while it is not there |

The config allows one binding per bound type, and refuses a host type that is bound itself. Each binding names a column of the bound type's table, checked when the API loads.

The app keeps four rules. `checkAccess` refuses a row that breaks one of the first two, and the touch trigger an update that changes the column of a row that is no draft.

- The column names a host of the declared type.
- The bound row is homed in its host's channel.
- The column is set at create, or by the server when it publishes a draft into its host.
- No update schema carries it: a bound row never moves to another host or loses it.

## Archived channels

Archiving closes a channel below the organization to writes and keeps it readable. The organization itself is never archived, only its tenant.

- **No writes.** It refuses every write to itself and to the channels inside it, every create inside it and every change to a product homed in it or below.
- **Still readable.** Fetches and the stream work as before. A list shows it when asked.
- **Nobody stuck.** A member can still be removed or leave, in it and in the channels inside it, and a share of a row in it can still end.
- **LTI tabs closed.** Its tabs of LTI tools do not open, and their LTI tools read no members there, until it is unarchived.
- **Delete or unarchive.** Both stay possible with the matching grant, `delete` or `update`.
- **Removed in time.** An archive sets `expiresAt`, the moment the channel is removed with all it holds. An unarchive clears it.
- **Nested channels close with it.** Each keeps its own flag: lists go by it, and an unarchive of the parent leaves it as it is. The archive action offers to set theirs too, with a default each app sets.

## In the interface

The frontend asks the permission engine only to shape the interface. The backend decides. A control calls `can(action, entityType, row)` from `useCan`, which runs `checkAccess` over the user's memberships. A control with no row, such as a create button, asks about a new row of that type homed at the channel.

`useCan` also applies the archive rule from the cached channel rows. `useCan({ ignoreArchive: true })` leaves it out, for the Settings tab, the unarchive control and the removal of members, which must stay reachable on an archived channel.

A channel's tabs ask the same question before a tab loads: `guardNavTabs` sends the user from a tab whose `requires` their grants lack to the first tab they allow, or to the channel's default path. When the memberships cannot be loaded, it lets the user through and the server decides.

## Enforcement points

| Path | Guard or helper | What it checks | On failure |
| --- | --- | --- | --- |
| Guard chain | [Guards](#guards) | Who acts, and whether they are in the tenant and the organization. Never consults the policy matrix. | 4xx before the handler ([Refusals](#refusals)) |
| Single row | `getValidProduct`, `getValidChannel` | Loads the row, checks it is in the request's tenant and organization, runs the permission engine | 404 for a row the caller may not read, 403 for a denied action on one it reads |
| Create and move | `resolveRowHome` | No row exists in the home yet. The read of the home channel is checked for the caller's actor, without an API key's access scopes, and the create check runs on the row as placed there | 404 for a home the caller may not read, 403 for a denied create in one it reads |
| Bulk | `splitByPermission` | The single-row checks for every id | Refused ids listed, a row a batch update's write refuses with 403 among them. 403 only when nothing is allowed |
| Product list | `listedProductsWhere`, `ownDraftsWhere` | The engine's read grants as SQL, inside the request's tenant and organization and bound to no host ([Read grants for a list](#read-grants-for-a-list)). Never loads rows to filter them | An empty list |
| Channel list | `readableChannelsWhere` | The engine's read grants as SQL, inside the request's tenant where it has one, published or a draft the caller reads | An empty list |
| Rows of one host | `boundRowsWhere` | The host's single-row check, then the published rows bound to it | 404 for a host the caller may not read |
| SSE dispatch | `accessDecisions` | One `checkAccessPerActor` per change or signal over the organization's subscribers | No frame. A change sent too wide leaks data because announced rows are fetchable |
| Catchup lanes | `laneStatus` | May the caller see an organization's frontier of a type | `opaque` or `forbidden` |

**Any grant the single-row path honours must appear in lists and over SSE**.

The Yjs relay decides an edit with the same engine, in its own process and without a call to the API. When a socket opens, it reads the row and the user's memberships in one tenant transaction and asks `checkAccess` for `update`. When an actor loses access during the session, the Yjs token route refuses the socket's next renewal, the socket closes within 90 seconds, and a reconnect is authorized again.

A channel's total and newest-post times of a type reach only a reader who reads every row of that type below the channel, whoever wrote it: an organization-wide read, or a grant at the channel or above it that reaches every row below it, with no row condition. Any other reader gets the counts without that type. Counters hold every existing, published row bound to no host.

A members list counts, per member, the rows the reader can list: its numbers are the reader's view of a member, never a total. How many channels of a type a member is in follows the channel rule, and takes a read of all the people below the channel too.

An aggregate your app counts in its own query filters by `listedProductsWhere` or follows the channel rule, or it counts rows a reader cannot list.

### Guards

You list a route's guards in `xGuard`, and they run in that order before the handler. The first proves who acts, or is `publicGuard` on a route anyone may call: a chain with neither is refused when its module loads. The next ones check that the actor is in the tenant and the organization the URL names.

Organization content runs behind `[userGuard, tenantGuard, orgGuard]`. Where an API key or access token may call, `actorGuard` takes the place of `userGuard`. The user's account runs behind `[userGuard]` alone. A handler reads only what its guards set: one that reads the organization behind `[userGuard]` alone fails the typecheck.

| Guard | Admits | Refuses with |
| --- | --- | --- |
| `publicGuard` | Anyone, with no actor | Nothing |
| `userGuard` | A session cookie: the signed-in user. The actor's bindings leave out a tenant whose sign-in methods refuse the session | 401 |
| `machineGuard` | An API key or an access token other than an installed LTI tool's, masked by its scopes, never a system admin | 401; 403 from a browser origin |
| `tokenGuard` | An access token other than an installed LTI tool's, for the MCP face | 401 |
| `ltiToolGuard` | An installed LTI tool's access token alone, with the binding its tab that opens implies in exactly the channel in the path ([LTI](./LTI.md#serving-members)) | 401 |
| `actorGuard` | Any of the three proofs | 401, 403 |
| `tenantGuard` | An actor with a foothold in the URL's tenant, a service account only in its tenant. Applies the tenant's sign-in methods | 403 `forbidden`, `sso_required` |
| `orgGuard` | The URL's organization in the tenant `tenantGuard` admitted to, for an actor bound to it or to a channel below it | 404 |
| `stepUpGuard`, `stepUpCodeGuard`, `stepUpEnrollGuard`, `stepUpFactorGuard` | A session that recently proved its user again, as much as the route asks | 403 `step_up_required` |
| `sysAdminGuard` | A system admin from an allowed IP address, on a session that proved a second factor, recently for a write | 403 `no_sysadmin`, `step_up_required` |

## Refusals

Each situation has one answer: no route, app or test meets two shapes for one cause.

A refusal the caller's request or state brings about carries severity `warn` or `info` and no log id. Severity `error` is kept for the app's faults, such as a row that must exist and is gone.

The members an answer names beside its type, such as `resource`, are top-level members of the error body.

| Situation | Answer | Why |
| --- | --- | --- |
| The tenant: missing, inactive, none of the actor's, or not an API key's tenant | 403 `forbidden`, `resource: 'tenant'` | A tenant id is no secret: every member knows it, and the one answer only says "not yours" |
| Anything under a tenant the caller may not read, missing and unreadable alike: an organization the tenant does not hold, a channel or product, a home channel named in a list query or a create, an invitation | 404 `not_found` with `entityType` | A 403 would confirm the id. An API key or access token without the scope of a type the route reaches beyond its own gets the same 404, except the home a create names |
| An action denied on a row the caller reads, a create its home denies, or a bulk call where nothing is allowed | 403 `forbidden`, `entityType` | The caller already knows the row |
| An API key or access token whose scopes cover none of those the route declares | 403 `forbidden`, `reason: 'insufficient_scope'`, `scope` | The answer confirms no id: the refusal comes before any row is loaded |
| A channel's members or invitations, or an invite, for a caller whose roles do not read that channel's people | 403 `forbidden`, `entityType: 'user'` | The caller reads the channel: the answer names what it may not read |
| A write in an archived channel, or into one | 403 `channel_archived` with `entityType` | The caller reads the channel, so the answer names the state that refuses, not the id |
| A role above the caller's on the channel: assigned, or held by the member or service account acted on | 403 `forbidden`, `reason: 'role_exceeds_actor'`, `role` | The caller may act on the channel: the answer names the role it may not hand out |
| A membership in a channel the menu nests, for someone outside its parent | 403 `parent_membership_required` with the parent's `entityType` | The channel's place decides, not a role: the answer names the channel to join first |
| A list option the caller may not use, such as another user's role filter | 403 `forbidden`, `reason` | Refused, never dropped: a dropped option answers a narrower question with the wider list |
| Another user the caller does not see, missing and unseen alike | 403 `forbidden`, `entityType: 'user'` | One answer hides existence, as a 404 would |
| A channel slug another channel of the same type holds in the tenant | `slug_exists` from create and rename. The slug check answers 409 taken, 204 free | A slug is unique inside its tenant alone, which every channel URL names. No answer tells one tenant another's channel names |
| A token this browser does not hold, or one that expired | 401 `<kind>_not_found` or `<kind>_expired` | The token was the proof, so without it the request is not authenticated |
| A passkey the server does not hold for the account | 404 `passkey_not_found` | The credential id comes from the caller's authenticator: the answer reveals no account |
| A link or invitation of another account than the signed-in one | 409 `user_mismatch` | The request conflicts with the signed-in account, not with the request's shape |
| An institution account, or an address the institution asserted, that another account holds | 409 `sso_conflict` or `sso_email_exists` | The caller's state, not a fault of the app |
| Not signed in, or a session that ended | 401 `unauthorized`, `no_session`, `session_expired` or `session_revoked` | The frontend sends a person to sign-in on these four alone |
| A tenant quota that is full | 403 `restrict_by_app`, or `restrict_by_org` for member seats | The tenant's quota, not a rate. Waiting does not lift it, so never a 429 |
| A tenant's invitation emails for the day spent | 429 `invitation_limit_reached` with `retryAfter` | A rate: the next day lifts it, and a system admin raises the tenant's `invitationEmailsPerDay` |
| An account-security route without the recent proof it asks | 403 `step_up_required` naming the methods | `withStepUp` opens the proof dialog on it and sends the request again |
| A sign-in method the tenant does not allow for this person | 403 `sso_required` with the connection | The tenant decides how the people it knows through a connection sign in |

## What members see

A role's `read` on `user` decides whom its holders see. Someone sees a person when their roles read one of that person's memberships:

- Every member holds a membership of the organization: an organization role that reads people sees the whole directory.
- A role on a channel below sees that channel's members.
- An elevated role sees the members of its channel and everything below it.
- Everyone sees themselves, and a system admin sees every account in the users table and the user search.

Someone who is in the organization only through a channel holds the organization role that channel's membership brings along (`broughtAlongRole`), and that role decides what they see there. If you give that role no grant on people or on the channels below, such a person sees the people of their channels alone. A role for people invited to the organization itself can see more.

The people a member sees show their `UserBase` fields, email address included: in member lists, on their profile and in the user search, which matches name and address. They also show `lastSeenAt`, when the user was last active in any of their tenants.

The directory and a channel's member list are two reads. A channel's member list needs the read of people at that channel: a grant reaches the memberships of its channel, and only an elevated role reaches those of the channels below. An organization member whose role reads people, but is not elevated, sees everyone in the directory yet may not open a project's member list without a role there that reads people.

Inviting and listing the channel's invitations take `update` on the channel and the read of its people, and resending an invitation takes `update` on that channel. The invitations show the addresses invited, never the account behind one. An organization member the inviter does not see, because the inviter reads this channel's people but not the directory, gets an invitation they accept, as an address outside the organization does.

Member counts per role go to whoever reads the channel's people, and the pending count only to whoever also lists its invitations. The name and avatar of whoever wrote a row a member reads stay visible, whoever it is.

If you change what members see, change the privacy statement too: it tells users the same.

## System admins

A system admin holds the `admin` system role, which counts only on a request from an allowed address, on a session that proved a second factor ([Authentication](./AUTHENTICATION.md)). It opens the system routes: accounts, tenants and their SSO connections, submissions and the newsletter. Every write there needs that factor proven on the session within the step-up window. A user's profile lists only the organizations the admin shares with that user.

A system admin never reaches a user's inbox, menu, notification preferences or exports. Of a user's account security they reach only recovery: signing the person out everywhere or removing a lost factor, each emailed to the person. Recovery and deletion never reach their own account or another system admin's.

Inside a tenant the role gives nothing. To work in an organization, a system admin joins it from the tenants table: a system write that gives the organization's most privileged role, and raises a lower one the admin holds there. A join takes a seat: a tenant without a free seat refuses it until its quota is raised, and a tenant that serves no one refuses it.

From then on the system admin is a member like any other. Their writes there ask for a step-up only where a member's do, and the tenant's sign-in methods and quotas bind them. The organization's admins see the join in the member list and its activities, and each later change under the system admin's name. Nobody acts as another user.

Support reads before it writes: the users table before the join, the organization's members page after it. To see a page as a given role sees it, invite an account with no system role at that role, and remove it after the case. Make the change as yourself, tell the user what changed, then leave the organization as any member does. Never hand anyone a session.

A membership left standing after the case keeps working:

- A stolen admin session reaches the organization without a step-up.
- A customer who deletes their account leaves their organization alive, held by support. Support is then its only admin, and the last-admin rule refuses their leave: deleting the tenant ends it.
- In a suspended tenant the membership drops out of the session, and the admin leaves only once the tenant is restored.

A user recovers from account-security trouble, such as a lost factor, through the step-up and recovery paths. A system admin's sign-out ends a user's sessions, as deleting the account or a `cookieVersion` bump for everyone does.
