---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# ArchiveToolCard takes no descendantsDefault

`ArchiveToolCard` takes only `channel`. Its switch to include the channels inside starts on, and shows only for a channel type with channel types below it, unless the row's counts say there are none.

## What & why

`'off'` had no caller. `'hidden'` was passed only for a channel with no channel types below it, where the card already leaves the switch out. Two apps also strip `included` before they pass the row, a habit from when the card typed its counts as channel types alone. The counts type takes product types too: pass the row whole.

## Blast radius

Apps that render `ArchiveToolCard` with `descendantsDefault`: the compiler refuses the removed prop. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Search `descendantsDefault` and remove the prop from each `<ArchiveToolCard>`.
2. Where a caller strips `included` first (`const { included: _included, ...channel } = project` or `{ ...project, included: undefined }`), pass the row whole: `<ArchiveToolCard channel={project} />`.

## Verify

```sh
grep -rn "descendantsDefault" frontend/src   # nothing
pnpm check
```
