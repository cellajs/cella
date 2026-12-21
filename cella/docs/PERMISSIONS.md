<!-- review:unreviewed -->
# Permissions

How Cella's contextual RBAC evaluates whether an actor can perform an action on a row across routes, lists, streams, Yjs, and the UI.

### TL;DR

Every check evaluates an **access** (actor, bindings, scopes) against the configured **policy matrix** and returns a permission decision. Roles live on container channels (such as organizations), and nested content inherits access from those channels. The engine lives in `shared/`, runs no database queries, and compiles read grants into SQL for list queries.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Channel** | Container entity holding roles and memberships; `organization` is the root channel. |
| **Product** | Content entity with no roles of its own; must declare a channel parent. |
| **Home** | Deepest non-null ancestor channel of a product row (where the row lives). |
| **Actor** | A user or service account making a request (vs a **visitor** with no actor). |
| **Binding** | A channel role assigned to an actor (user membership or service-account binding). |
| **Elevated role** | Channel role whose product and `user` grants cascade down to rows homed in nested channels. |
| **Participant** | Lowest organization role when nested channels exist; grants `read` on the organization alone. |
| **Policy cell** | Matrix value for `(entity, channel, role, action)`: `0` (deny), `1` (allow), or `'own'` (`createdBy` match). |

## Architecture

```
hierarchy-config.ts + permissions-config.ts (validated at boot)
  ↓
Permission engine (shared/, pure, ORM-free)
  1. Order channels most-specific → organization
  2. Match actor bindings to policy cells (1 | 'own' | 0)
  3. Evaluate draft, grants, and share (single row) or return read grants (lists)
  ↓
Backend routes (single row + SQL grants) · SSE dispatch · Yjs relay · Frontend (`useCan`, UI only)
```

Because callers pass bindings and row fields in memory, the API, SSE dispatcher, Yjs relay, and browser evaluate identical rules.

## The access presented

Every check takes an `Access` value built by backend handlers via `accessFrom(ctx)`:

- **Session:** Unmasked actor bindings.
- **API key or access token:** Narrowed by [access scopes](./INTEROPERABILITY.md#access-scopes) (reading `user` requires `user:read`).
- **Visitor:** No actor or bindings; reads only explicitly shared rows.

Access revocations propagate within bounded windows across REST, SSE, and Yjs ([Revocation](./authentication/SESSIONS.md#revocation)).

## The policy consulted

Declare channels, roles, and products in `shared/config/hierarchy-config.ts` and policy cells in `shared/config/permissions-config.ts` together (policies are default-deny: omitted actions and rows deny):

```ts
export const roles = createRoleRegistry(["admin", "member"] as const);

export const hierarchy = createEntityHierarchy(roles)
  .user()
  .organization({ roles: ["admin", "member"], elevated: ["admin"] })
  .product("attachment", { parent: "organization" })
  .build();
```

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

A product row's **home** is its parent channel (or nearest non-null ancestor when declared in `nullableAncestors`). Moving a row between homes requires a `~move` endpoint checked as `create` in the target home; updates never change ancestor IDs, and channels never change parents.

Policy rows govern four target shapes:

- **Channel on itself:** What channel members can do to that channel.
- **Ancestor on child channel:** What parent members can do to child channels. Only parent rows grant `create`; only `elevated` roles may hold `update` or `delete` here.
- **Channel on product:** Standard roles apply only to rows homed at their channel; `elevated` roles cascade down to nested channels; grants never propagate upward.
- **Channel on `user`:** Only `read` is valid; controls directory and member visibility ([What members see](#what-members-see)).

### Role rank and bindings

Declare a channel's roles from most to least privileged, with elevated roles first. Startup validation fails if a lower role holds a channel or `user` grant that a higher role lacks, or if the lowest role holds any grant another role lacks.

When an app defines nested channels, the organization's lowest role must be `participant` (restricted strictly to `read` on `organization`). Adding a user's first nested-channel membership assigns `participant` automatically until explicitly removed.

- **No privilege escalation:** Actors cannot assign a role higher than their own, nor demote or remove a higher-ranked member (applies equally to invitations and service accounts).
- **Elevated parents and lowest role:** Any channel manager can assign the channel's lowest role; an elevated ancestor role can assign any role on nested channels. Removing a member deletes their pending invitations in that channel and nested channels.
- **Dropped roles:** Roles removed from config cannot be assigned; existing memberships or invitations reject edits until migrated.
- **Federations:** LTI and institutional SSO assign the organization's lowest role (startup fails if enabled while that role is elevated or can `update`/`delete` any channel).

## The permission returned

Every tier calls the `checkAccess*` family:

```ts
checkAccess(access, action, row);         // single-row check
checkAccessPerRow(access, action, rows);  // one actor, many rows (bulk splits)
checkAccessPerActor(accesses, action, row); // many actors, one row (SSE fan-out)
```

Each ancestor channel ID on a row is **tri-state**: a string ID, `null` (explicitly absent), or `undefined` (missing required ID, throws).

All enforcement paths live in [Enforcement](./permissions/ENFORCEMENT.md). Core guarantee: **any grant the single-row path allows must appear in lists and over SSE**.

## Row conditions

Two closed mechanisms evaluate permissions against a row's own columns (no custom or cross-row conditions, because every rule must also compile to SQL for list queries):

- **`'own'`:** Grants access only when `createdBy` matches the actor.
- **`shared`:** Extends visitor `read` access to one published product row via its [link code](./INTEROPERABILITY.md#links-and-shares). Signed-in actors never read through shares, and lists never return shared rows to visitors.

Shareable product types declare `visitorView()` in permissions config and spread `shareColumns` on their table. Sharing (`~share`) requires `update` permission in a tenant whose kind permits public sharing; ending a share (`~unshare`) is allowed for anyone with `update`, the sharer, or an organization admin. Because link codes are permanent, re-sharing reactivates the same link.

### Drafts

Any row with `publishedAt === null` is a draft, enforced identically across single rows, lists, and SSE.

- **Product drafts:** Visible only to their author (`createdBy`), excluded from regular lists and sync. Declaring `drafts: true` requires `publishedColumn` on the table; passing a draft-capable row without `publishedAt` throws. Pre-publish files uploaded with `draft: true` sign only for their uploader until published.
- **Channel drafts:** Enabled via `drafts: { prepareRoles }` in hierarchy config. Visible to members and editors; pending invitations wait until publish except those for `prepareRoles`, which send immediately.

## Archived channels

Archiving a nested channel makes it read-only before the permission engine runs (organizations cannot be archived; suspend or delete their tenant instead):

- **Writes blocked, reads open:** Rejects edits, creates, and product updates/deletes in the channel and its nested channels while fetches, SSE, and list queries stay open.
- **Exit paths and management:** Leaving, member removal, invitation listing/withdrawal, ending shares, unarchiving (`update`), and deleting (`delete`) remain open. LTI tabs cannot launch or read members while archived.
- **Inheritance and expiry:** Nested channels inherit the parent's read-only block while keeping their own archived flag. Archiving sets `expiresAt` for scheduled removal; unarchiving clears it.

## In the interface

The frontend runs the permission engine strictly to shape UI controls; the backend always enforces authorization. Components call `can(action, entityType, row)` from `useCan` over cached memberships (passing a synthetic row homed at the target channel for create buttons).

`useCan` applies the archive rule from cached channels; pass `useCan({ ignoreArchive: true })` for controls that stay enabled on archived channels (Settings, unarchive, member removal).

## What members see

A channel role's `read` grant on `user` controls whom members can see across member lists, profiles, and user search (exposing `UserBase` fields including email and `lastSeenAt`):

- **Directory vs channel members:** An organization role with `user` read sees the full organization directory, while a nested-channel role sees only that channel's members (`elevated` roles cascade down). Viewing a specific channel's member list requires a `user` read grant reaching that channel.
- **Participants:** Users who hold only `participant` on the organization see only members of their own nested channels. Every user sees themselves; author names and avatars on readable rows remain visible regardless.
- **Invitations:** Listing or sending channel invitations requires `update` on the channel plus `user` read there (resending requires `update`). Invitations expose only invited email addresses; inviting an unseen org member sends a standard invitation they must accept.

## System admins

The `admin` system role activates only from an allowlisted IP on a session with a verified second factor ([Authentication](./AUTHENTICATION.md)) and unlocks system routes (accounts, tenants, SSO connections, submissions, newsletter). System admins cannot read a user's inbox, menu, preferences, or exports, and recovery or deletion cannot target themselves or another system admin.

Inside tenants, the system role grants no permissions; to work inside an organization, a system admin must join it as a member ([Support an organization](./deployment/RUNBOOKS.md#support-an-organization)).
