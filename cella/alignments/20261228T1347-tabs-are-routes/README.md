---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: SlotTabHost, $tool
---
<!-- review:unreviewed -->

# A page tab is a route, and `$ltiTab` is the address of LTI tabs

`SlotTabHost` and the `$tool` routes are deleted. An app renames the `$tool.tsx` route of each channel it owns to `$ltiTab.tsx` and deletes its component. A module tool can no longer register in a `*.tabs` slot.

## What & why

A tab could be a child route with `staticData.navTab` or a tool in a `*.tabs` slot, and no app used the second way. `SlotTabHost`, `/system/$tool`, `findActiveTab` and the `*.tabs` entries of `SlotContexts` are deleted. The `$ltiTab` route renders nothing: `ChannelPageTabs` holds the channel's LTI tabs, which stay loaded when the person opens another tab. `*.tabs` slots still order and hide tabs, and an unknown path under `/system` now leads to its landing tab.

## Blast radius

projectcampus: the course, course section and project routes. edumaterials: the course route. raak and tracy: only template files. Tab URLs, stored arrangements and LTI tab ids stay the same: no wire, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `git mv` each app-owned `$tool.tsx` route file to `$ltiTab.tsx`, and write `$ltiTab` in its `createFileRoute` path. A route left as `$tool` hides that channel's LTI tabs without a type error.
2. Delete the route's `component` and the component itself, as `organization/$ltiTab.tsx` has none. The channel's page keeps `ChannelPageTabs`, which opens the tab.
3. Replace a module tool with `slot: '<channel>.tabs'` by a child route of that channel's layout with the same fields in `staticData.navTab`.

## Verify

```sh
! git grep -nE 'SlotTabHost|\$tool\b' -- frontend/src
pnpm check
```
