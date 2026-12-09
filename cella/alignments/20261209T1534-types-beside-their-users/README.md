---
breaking: true
clientCacheBump: false
caughtBy: compiler
roots: backend, frontend
---

# Types move to the module their users live in

App code that imports one of the types below from its old module imports it from its new one. The codemod takes each
name out of the old import and adds it to an import of the new module, or a new `import type`.

## What & why

Each type sat in a file that never used it, beside a module of the same concept, or in a file of its own. It now lives
where its users or its builder are:

| Type | Old module | New module |
|---|---|---|
| `MembershipChannel` | `#/lib/module` | `#/modules/memberships/helpers/membership-helpers` |
| `PlatformFetchOpts` | `#/modules/auth/flows/lti/helpers/platform-fetch` (deleted) | `#/modules/auth/flows/lti/helpers/platform-memberships` |
| `UserMenu`, `UserMenuItem` | `~/modules/me/types` | `~/modules/navigation/types` |
| `UploadTokenQuery` | `~/modules/me/types` | `~/modules/common/uploader/types` |
| `EntityRoute` | `~/modules/navigation/types` | `~/utils/channel-route` |
| `InviteFieldProps` | `~/modules/user/invite-submit` | `~/modules/user/invite-fields` |
| `BreakpointKey` | `~/modules/common/data-grid/types` | `~/hooks/use-breakpoints` |
| `VisitorViews` | `shared/permissions/visitor-views` (deleted) | `shared` |

## Blast radius

App files that import a moved type, among them the pinned `lti-context-channel.app.ts` and an app's own menu, export
and form code. `InsertActivityModel`, `OpenApiParameter` and `OpenApiRequestBody` are gone. Types only: no wire, cache
or schema change.

## Run

```sh
pnpm cella align run 20261209T1534-types-beside-their-users                                # report only
pnpm cella align run 20261209T1534-types-beside-their-users -- rewrite backend frontend    # apply
```

## Manual steps

1. A relative import of a moved type, such as `'../types'` in a copied data-grid file, imports it from its new module; the compiler names each one.
2. Code that used a removed type declares it where it is used: `typeof activitiesTable.$inferInsert`, `OpenAPIV3_1.ParameterObject` or `OpenAPIV3_1.RequestBodyObject`.

## Verify

```sh
pnpm cella align run 20261209T1534-types-beside-their-users   # prints 0 imports to rewrite
pnpm check
```
