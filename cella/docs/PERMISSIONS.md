<!-- review:unreviewed -->
# Permissions

This page explains Cella's contextual RBAC: how the permission engine evaluates whether an actor can perform an action on a row across routes, lists, streams, and the UI.

### TL;DR

Every check evaluates an **access** (actor, bindings, scopes) against the configured **policy matrix** and returns a permission decision. Roles live on container channels (such as organizations), and nested content inherits access from those channels. Creator-only rules compare the actor with the row's `createdBy` column.

The engine is pure and runs no database queries. Single-row checks evaluate passed-in row fields; list queries request read grants as data and compile them into SQL.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Channel** | Container entity holding roles and memberships. `organization` is the root channel every other channel nests under. |
| **Product** | Content entity with no roles of its own; inherits permissions from ancestor channels. Must have a channel parent. |
| **Home** | Deepest non-null ancestor channel of a product row (where the row lives). |
| **Actor** | A user or a service account making a request. |
| **Binding** | A channel role assigned to an actor: a **membership** for a user, or a stored binding for a service account. |
| **Grant** | Permission a channel role provides for one action on an entity type: all reached rows, or rows matching a row condition. |
| **Elevated role** | A channel role whose grants on products and users cascade down to rows homed in nested channels. |
| **Participant** | The lowest organization role in an app with nested channels; grants `read` on the organization itself and nothing else. |
| **Row to check** | Target descriptor containing entity type, optional ID, ancestor channel IDs, and optional row fields. |
| **Policy cell** | Matrix value: `0` (deny), `1` (allow), or a row condition such as `'own'`. |
| **Action** | `create`, `read`, `update`, or `delete`. |
| **Access scope** | Mask on an API key or access token restricting what the actor's bindings can exercise. |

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
│      │  2. bindings         policy cell per (channelType, role) │            │
│      │       1           → grant                                │            │
│      │       condition   → grant on matching rows               │            │
│      │       0           → deny                                 │            │
│      │  3. single row     draft, grants, share → can per action │            │
│      │  4. list query       read grants returned as data        │            │
│      └───┬───────────┬────────────────┬────────────────┬────────┘            │
│          │           │                │                │                     │
│   ┌──────▼─────┐ ┌───▼──────────┐ ┌───▼───────────┐ ┌──▼─────────────┐       │
│   │ Backend    │ │ SSE dispatch │ │ Yjs relay     │ │ Frontend       │       │
│   │ routes     │ │              │ │               │ │                │       │
│   │ single row │ │ per change,  │ │ WS upgrade,   │ │ `useCan` per   │       │
│   │ + grants   │ │ all org      │ │ no API        │ │ control over   │       │
│   │ as SQL for │ │ subscribers  │ │ round-trip    │ │ memberships    │       │
│   │ lists      │ │ at once      │ │               │ │ (never trusted)│       │
│   └────────────┘ └──────────────┘ └───────────────┘ └────────────────┘       │
└──────────────────────────────────────────────────────────────────────────────┘
```

The engine lives in `shared/` with no ORM or database dependencies. Callers pass in bindings and row fields, allowing the API, Yjs relay, and browser to evaluate identical rules.

## The access presented

Every check requires an `Access` value representing either an actor (with its bindings and scopes) or a visitor. Backend handlers build it via `accessFrom(ctx)`, never manually.

- **Session:** Unmasked actor bindings.
- **API key or access token:** Narrowed by its [access scopes](./INTEROPERABILITY.md#access-scopes). Reading users (`user` entity) requires `user:read`.
- **Visitor:** No actor and no bindings; can read only explicitly shared rows.

Access revocations propagate within bounded timeframes across REST, SSE streams, and Yjs ([Revocation](./authentication/SESSIONS.md#revocation)).

## The policy consulted

Declare channels, channel roles, and products in **`shared/config/hierarchy-config.ts`**:

```ts
export const roles = createRoleRegistry(["admin", "member"] as const);

export const hierarchy = createEntityHierarchy(roles)
  .user()
  .organization({ roles: ["admin", "member"], elevated: ["admin"] })
  .product("attachment", { parent: "organization" })
  .build();
```

Declare role grants in **`shared/config/permissions-config.ts`**:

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

Edit both files together because the matrix references the hierarchy's channels and roles. Each line such as `channels.organization.member(...)` sets policy cells for one channel role. Policies are default-deny: omitted actions and missing rows deny.

A product row's **home** is its declared parent channel, or the nearest non-null ancestor when the parent is declared in `nullableAncestors` and omitted on the row. Memberships are homed at their channel. Moving a row to another home requires a `~move` endpoint (checked as a `create` in the target home). Updates never modify ancestor channel IDs, and channels never change parents.

- **Self rows** (channel on itself): What members of a channel can do to that channel.
- **Parent rows** (ancestor channel on a child channel): What parent members can do to child channels. Only parent rows grant `create`, since no user belongs to a channel before creation. Only elevated roles may hold `update` or `delete` here because managing a channel grants control over all its roles.
- **Home rows** (products): What a channel role can do to rows homed at its channel (`create` permits creating inside that channel).
- **User rows** (`user`): Only `read` is valid; controls directory and member visibility ([What members see](#what-members-see)).

Grants on products and users follow three cascade rules:

- Standard channel roles apply only to rows homed at their channel.
- `elevated` roles apply to rows homed at their channel and all nested channels.
- Grants never propagate upward to ancestor channels.

Channels have no home: grants on any ancestor channel apply in full. For example, if projects are the parent of attachments, a regular organization member accesses a project's attachments only through a project role, whereas an elevated organization admin can access all of them.

### Role rank and bindings

Declare a channel's roles from most to least privileged, with elevated roles first. Startup validation fails if any policy contradicts this rank: a lower-ranked role cannot hold a channel or `user` grant that a higher-ranked role lacks, and the lowest role cannot hold any grant another role lacks.

When an app defines nested channels, the organization's lowest role must be `participant`, restricted to `read` on `organization` alone (startup validation rejects any extra grants). Adding a user's first membership in a nested channel automatically assigns them `participant` on the organization until explicitly removed.

Role rank governs who can grant or modify access:

- **No privilege escalation:** Actors cannot assign a channel role higher than their own, nor demote or remove a member holding a higher role.
- **Invitations:** Checked when sent. Withdrawing, resending, or re-inviting an email address requires permission to assign that invitation's role. Removing a member deletes their pending invitations in that channel and nested channels.
- **Lowest role and elevated parents:** Any channel manager can assign the channel's lowest role. An elevated role on an ancestor channel can assign any role on nested channels.
- **Dropped roles:** A channel role removed from configuration cannot be assigned, and existing memberships or invitations with that role reject edits until migrated.
- **Federations:** LTI provisioning and institutional sign-in assign the organization's lowest role. Startup validation fails if `lti` or `sso` is enabled while that role is elevated or holds `update` or `delete` on the organization or any nested channel.
- **Service accounts:** Creating a service account, issuing or rotating its API keys, and re-enabling it follow the same rank rules.

## The permission returned

Every tier calls the **`checkAccess*` family**:

```ts
checkAccess(access, action, row); // → PermissionResult: single-row request check
checkAccessPerRow(access, action, rows); // → Map<string, PermissionResult>: one actor, many rows (bulk splits)
checkAccessPerActor(accesses, action, row); // → boolean[]: many actors, one row (stream fan-out)
```

Each ancestor channel ID on a row to check is **tri-state**:

- a channel ID string
- `null`: explicitly not under that ancestor
- `undefined`: missing required ID (throws an error)

All enforcement paths are documented in [Enforcement](./permissions/ENFORCEMENT.md). Core guarantee: **any grant the single-row path allows must appear in lists and over SSE**.

## Row conditions

Two mechanisms evaluate permissions against a row's own columns:

- **Row condition (`'own'`):** A policy cell such as `'own'` grants access only on matching rows (`createdBy` matches the actor), unlike `1` which grants access to every reached row.
- **Share (`shared`):** Extends visitor `read` access to one published product row via its [link code](./INTEROPERABILITY.md#links-and-shares).

This set is **closed** to `own` and `shared`. Every rule must evaluate locally from one row in memory and compile to SQL for list queries, with no cross-row or app-defined conditions.

Product types supporting public shares declare `visitorView()` in permissions config and spread `shareColumns` on their database table (release verification rejects mismatches). A signed-in actor never reads through a share, and list queries never return shared rows to visitors.

Sharing (`~share`) requires `update` permission on the row in a tenant whose kind permits public sharing; calling `~share` again can update the end date. Ending a share (`~unshare`) is allowed for anyone with `update`, the member who shared it, or an organization admin. Members see the row's `shared` state and end date, and can filter lists by `shared`. Because a row keeps its link code permanently, re-sharing reactivates the same link.

### Drafts

Any row with `publishedAt === null` is a draft. The engine enforces draft rules identically across single-row checks, lists, and SSE streams.

Product drafts are visible only to their author (`createdBy`). They stay out of regular lists (`listedProductsWhere`) and sync, appearing only in the caller's drafts list (`ownDraftsWhere`). Declaring `drafts: true` requires `publishedColumn` on the table (mismatches fail startup), and passing a draft-capable row without `publishedAt` throws an error.

Files uploaded into a draft row with `draft: true` sign only for their uploader until the row is published or saved into a published description. This prevents other channel readers from opening files attached to an invisible draft.

A channel starts as a draft only when its hierarchy entry declares `drafts: { prepareRoles }` and creation requests a draft. Draft channels are visible to their members and anyone who can update them. Pending invitations wait until publish, except those for `prepareRoles`, which send immediately so preparers can set up the channel.

## Archived channels

Archiving a nested channel makes it read-only before the permission engine runs. Organizations cannot be archived; only their tenant can be suspended or deleted.

- **Writes blocked:** Rejects edits to the channel or nested channels, creating items inside them, and updating or deleting products homed in them.
- **Reads open:** Fetches, SSE streams, and explicit list queries continue to work.
- **Exit paths open:** Members can still leave or be removed (including in nested channels), invitations can be listed or withdrawn, and existing product shares can be ended.
- **LTI tabs closed:** LTI tabs cannot launch, and installed LTI tools cannot read members while archived.
- **Unarchive or delete:** Remain permitted with `update` or `delete` grants.
- **Scheduled removal:** Archiving sets `expiresAt` for automatic deletion with all nested content; unarchiving clears it.
- **Nested channels:** Inherit the read-only block while an ancestor is archived, while keeping their own archived flag. Archiving can optionally flag nested channels; unarchiving the parent keeps flags set directly on nested channels intact.

## In the interface

The frontend runs the permission engine strictly to shape UI controls; the backend always enforces authorization. Components call `can(action, entityType, row)` from `useCan`, which evaluates `checkAccess` against cached memberships. Controls without an existing row (such as create buttons) pass a synthetic row homed at the target channel.

`useCan` also applies the archive rule from cached channel rows. Pass `useCan({ ignoreArchive: true })` for controls that must remain enabled on archived channels (Settings tab, unarchive control, and member removal).

Channel navigation uses `guardNavTabs` to redirect from a channel tab whose `requires` grants fail to the first allowed tab, or to the channel's default path. If memberships fail to load, it permits navigation and lets the server decide.

## What members see

A channel role's `read` grant on `user` determines whom its holders see. A member sees another user when their roles grant `user` read on any channel where that user holds a membership:

- Every member holds an organization membership: an organization role with `user` read sees the entire organization directory.
- A nested channel role with `user` read sees that channel's members.
- An elevated role sees members of its channel and all nested channels.
- Every user sees themselves; a system admin sees all accounts in the system users table and user search.

Users in an organization only through a nested channel hold the `participant` role and see only members of their own channels. Visible users expose `UserBase` fields (including email) and `lastSeenAt` (last activity in any tenant) in member lists, profiles, and user search (matching name and email).

The organization directory and a channel's member list are separate reads. Viewing a channel's member list requires a `user` read grant reaching that channel (either on the channel itself or via an elevated ancestor role). A non-elevated organization member with directory read still cannot open a project's member list without a project role that reads users.

Listing or sending channel invitations requires `update` on the channel and `user` read at that channel; resending requires `update`. Invitations expose invited email addresses, never underlying accounts. If an inviter cannot see an existing organization member, inviting them sends an invitation they must accept, just like an external address.

Role member counts go to anyone who reads the channel's users; pending invitation counts require invitation list access. Author names and avatars on readable rows remain visible regardless of user visibility. If you change what members see, update the privacy statement to match.

## System admins

A system admin holds the `admin` system role, active only on requests from an allowlisted IP address using a session with a verified second factor ([Authentication](./AUTHENTICATION.md)). It unlocks system routes (accounts, tenants, SSO connections, submissions, and the newsletter), with every write requiring a second factor verified within the step-up window.

System admins cannot access a user's inbox, menu, notification preferences, or exports, and user profiles list only organizations shared with the admin. Account security access is limited to recovery (signing the user out everywhere or removing a lost factor, emailing the user each time). Recovery and deletion cannot target the admin's own account or another system admin.

Inside tenants, the system role grants no permissions. A system admin who needs to work inside an organization must join it as a member ([Support an organization](./deployment/RUNBOOKS.md#support-an-organization)).
