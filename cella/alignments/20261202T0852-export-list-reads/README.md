---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: registerEntityQueryKeys, readOne, bundleSection
---

# Product and channel modules give an export their rows

An export reads each product type through a plain list fetch, the fourth argument of `registerEntityQueryKeys`, and names
each channel through `readOne` on its module config. A product module without a list fetch is left out of every export as
unreadable; a channel without `readOne` is listed without its name or row.

## What & why

`readWholeList` pages the list fetch and checks the rows against the list's total: the range read alone cannot tell that
it holds every row. `ChannelModuleConfig.readOne` reads a channel its rows name that the exporter is no member of. A
`bundleSection` on a module declares its record, documents, folder and table; without one the row is the record.

## Blast radius

An app with product types besides attachment, or channels besides the organization. Nothing fails without these steps: an
export says what it left out. No database change, no lens.

## Run

No script: manual.

## Manual steps

1. Each product module's `query.ts` that registers a range fetch: a fourth argument that spreads its `query` into the list request with `orderBy: 'createdAt asc'`, as `attachment/query.ts` does, and `exactTotal: true` only where the list route takes it, as the attachments route does: a route that always counts exactly has no such parameter.
2. Each channel module below the organization: `readOne` on its module config, as `organization-module.tsx` does.
3. Optional, per module: a `bundleSection` for a table or documents of its rows (`attachment/bundle-section.ts` is the reference).

## Verify

Export an organization from its settings at the Data level and read `manifest.json`: `skipped` lists no type you meant to
export, and every channel in `channels` has a name.

```sh
pnpm check
```
