---
breaking: false
clientCacheBump: false
---

# An app's own URL overlays are listed in `overlay-search-keys.app.ts`

`useSearchParams` leaves the search params of URL overlays out of a list's state: the user sheet, each product's
`deepLinkParam` and the attachment dialog's `groupId`. An app with a sheet or dialog of its own that a search param
opens over a list adds that param, and each param that opens with it, to `appOverlaySearchKeys` in the new
`frontend/src/hooks/overlay-search-keys.app.ts`.

## What & why

An overlay's param in a list's state re-renders the table behind the overlay on each open and close, scrolls its table
bar back up, and lets a later `setSearch` write a stale value back. The template knows its own overlays, and
`appOverlaySearchKeys` names the app's.

## Blast radius

Apps with a URL overlay of their own over a list page. The stub arrives empty with the upgrade, and an empty list keeps
today's behavior. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. For each sheet or dialog of the app's own that a search param opens over a list, add the param and each param beside it to `appOverlaySearchKeys`. A product's `deepLinkParam` needs no entry.

## Verify

```sh
pnpm check
```

Open and close the app's overlay over a list page: the table bar stays where it was.
