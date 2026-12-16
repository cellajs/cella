---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appOverlaySearchKeys, overlay-search-keys
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 1d55860d) -->

# useSearchParams takes the list's own search schema

`useSearchParams` requires `schema`, a zod object with the search keys the list itself reads and writes, and takes no
type argument. `frontend/src/hooks/overlay-search-keys.app.ts` is deleted, and an app deletes its copy. A route schema
that also declares the param of a sheet or dialog is split in two.

## What & why

The hook held every key of the URL but those of a sheet or dialog, which it knew from two hardcoded names,
`appOverlaySearchKeys` and each product's `deepLinkParam`. A param that list missed entered the list's state and its
query. The hook now holds the keys of `schema` alone. `attachmentsSearchSchema`, `usersSearchSchema` and
`membersSearchSchema` are such schemas, typed `AttachmentsSearch`, `UsersSearch` and `MembersSearch`, and each route
schema extends its list's.

## Blast radius

Every app with a list of its own that calls `useSearchParams`, and every app that filled `overlay-search-keys.app.ts`.
The typecheck names each call. No database or cache change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. In each `useSearchParams<T>(…)` call, drop the type argument and pass `schema`: the route's search schema where every key of it is the list's. A grid in local state passes one too, as `organizations-grid.tsx` does.
2. Not caught by the compiler. Where that route schema also declares a param that opens a sheet or dialog, pass a schema without it and let the route schema extend that one, as `usersRouteSearchParamsSchema` extends `usersSearchSchema`.
3. Caught by the compiler. Rename `AttachmentsRouteSearchParams`, `UsersRouteSearchParams` and `MembersRouteSearchParams` to `AttachmentsSearch`, `UsersSearch` and `MembersSearch`.
4. Not caught by the compiler. Delete `frontend/src/hooks/overlay-search-keys.app.ts`.

## Verify

```sh
test ! -e frontend/src/hooks/overlay-search-keys.app.ts
! git grep -n "appOverlaySearchKeys" -- frontend/src
pnpm check
```
