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
| **Participant** | The organization's last role in an app with a channel below it: reads the organization itself and nothing else. |
| **Actor** | Who acts: a user or a service account. |
| **Binding** | A role on a channel, whoever holds it: a membership for a user, a stored binding for a service account. |
| **Row to check** | What is acted on: entity type, optional id, its ancestor channel ids, optionally the row's fields. |
| **Policy cell** | `0` denies, `1` allows, and a row-condition name such as `'own'` allows on qualifying rows. |
| **Action** | `create`, `read`, `update`, `delete`. |
| **Access scope** | The mask an API key or access token puts over its actor's bindings. |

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
│      │  3. one row?         draft, grants, share                │            │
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

A revocation reaches each holder of access within a known bound ([Revocation](./authentication/SESSIONS.md#revocation)).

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

A membership is written through a path its channel's managers allow, such as an invitation. A first membership in a channel below the organization also makes the person a participant of the organization, which stays until someone removes it.

You declare a channel's roles from most to least privileged, the elevated ones first, and that order is their rank. The configuration refuses to load when its cells contradict the rank: a later role may hold no channel or people cell an earlier one lacks, and the least role no cell of any type that another role lacks. The rank decides who may grant what:

- **No higher role:** nobody hands out a role above the one they hold on the channel.
- **No higher member:** nobody demotes or removes a member who holds a role above theirs.
- **Invitations:** checked when sent. Withdrawing or resending one is checked as handing out its role, and so is inviting its address again, which also gives it the role that invite names.
- **Removed members:** removing a member deletes their open invitations in that channel and below.
- **Least role:** anyone may give the least-privileged role.
- **Dropped role:** a role the configuration no longer declares is given to nobody, and its holder or invitation is refused every change. An app that removes a role moves the rows that hold it in a migration.
- **Any role:** an elevated role above the channel.
- **Federations:** an LTI provisioning and an institution sign-in give the organization's least role. The backend does not start with `lti` or `sso` on while that role administers anything: is elevated, or holds an `update` or `delete` cell on its channel or one below.
- **Service accounts:** the same rules hold for creating one, issuing or rolling its keys and re-enabling it.

An organization with a channel below it declares `participant` as its last role. The template gives that role one cell, `read` on the organization, and the configuration refuses any other.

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

Every path that enforces a decision is in [Enforcement](./permissions/ENFORCEMENT.md), a list's read grants among them: **any grant the single-row path honours must appear in lists and over SSE**.

## Row conditions

Two mechanisms decide by the row's columns:

- **Row condition:** a name such as `'own'` in a policy cell grants only on matching rows, where a `1` grants on every row the role reaches.
- **Share:** widens only a visitor's `read`, to the one shared row whose [link code](./INTEROPERABILITY.md#links-and-shares) the visitor presents.

The set is **closed** to `own` and `shared`: every rule must be evaluable from the row alone, by the engine wherever it runs and as a list's SQL. No cross-row or app-defined condition exists.

You declare a visitor view per product type with `visitorView()`, and its table spreads `shareColumns`: the migration's verify refuses one without the other. A share opens a published row to a visitor who presents its link code, until the row is deleted or the share ends. A signed-in actor never reads through a share, and no list shows a visitor a shared row. Members see the row's `shared` field and its end.

A member who may update the row shares it with `~share`, in a tenant whose kind shares with the public: a second share may move its end. A row keeps its link for life: a share after an end opens the same link again, to whoever kept it. `~unshare` ends the share, for whoever may update the row, the member who shared it and an organization admin. The type's list filters by `shared`.

### Drafts

A row whose `publishedAt` is null is a draft, and the permission engine's draft rule holds for every check, list and stream alike. A product draft shows to its author alone, and no list holds one: a list holds the published rows (`listedProductsWhere`), and a drafts tab the caller's own (`ownDraftsWhere`).

Declare `drafts: true` on a product whose table spreads `publishedColumn`: the backend refuses to start when the two disagree, and the engine refuses a row of such a type passed without `publishedAt`.

A file uploaded into a draft row is a draft too, when its create says `draft`. It signs for its uploader alone and becomes readable when a write puts it in a published row: the row's publish, or a later edit of its description. Without that, a reader of the channel can open the files of a row they cannot see.

A channel starts as a draft only when you declare `drafts: { prepareRoles }` in its hierarchy entry and the create asks for one. It then shows to its members and to whoever may update it.

A draft channel's invitations wait for the publish. Those for its `prepareRoles` go out at once, so those people can set it up.

## Archived channels

Archiving closes a channel below the organization to writes and keeps it readable. It is the one rule decided ahead of the permission engine. The organization itself is never archived, only its tenant.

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

## What members see

A role's `read` on `user` decides whom its holders see. Someone sees a person when their roles read one of that person's memberships:

- Every member holds a membership of the organization: an organization role that reads people sees the whole directory.
- A role on a channel below sees that channel's members.
- An elevated role sees the members of its channel and everything below it.
- Everyone sees themselves, and a system admin sees every account in the users table and the user search.

Someone who is in the organization only through a channel is a participant: they see the people of their channels alone. A role for people invited to the organization itself can see more.

The people a member sees show their `UserBase` fields, email address included: in member lists, on their profile and in the user search, which matches name and address. They also show `lastSeenAt`, when the user was last active in any of their tenants.

The directory and a channel's member list are two reads. A channel's member list needs the read of people at that channel: a grant reaches the memberships of its channel, and only an elevated role reaches those of the channels below. An organization member whose role reads people, but is not elevated, sees everyone in the directory yet may not open a project's member list without a role there that reads people.

Inviting and listing the channel's invitations take `update` on the channel and the read of its people, and resending an invitation takes `update` on that channel. The invitations show the addresses invited, never the account behind one. An organization member the inviter does not see, because the inviter reads this channel's people but not the directory, gets an invitation they accept, as an address outside the organization does.

Member counts per role go to whoever reads the channel's people, and the pending count only to whoever also lists its invitations. The name and avatar of whoever wrote a row a member reads stay visible, whoever it is.

If you change what members see, change the privacy statement too: it tells users the same.

## System admins

A system admin holds the `admin` system role, which counts only on a request from an allowed address, on a session that proved a second factor ([Authentication](./AUTHENTICATION.md)). It opens the system routes: accounts, tenants and their SSO connections, submissions and the newsletter. Every write there needs that factor proven on the session within the step-up window. A user's profile lists only the organizations the admin shares with that user.

A system admin never reaches a user's inbox, menu, notification preferences or exports. Of a user's account security they reach only recovery: signing the person out everywhere or removing a lost factor, each emailed to the person. Recovery and deletion never reach their own account or another system admin's.

Inside a tenant the role gives nothing: a system admin who must work in an organization joins it as a member ([Support an organization](./deployment/RUNBOOKS.md#support-an-organization)).
