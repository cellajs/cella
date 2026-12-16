---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: hideable, isChannelHideable, not_hideable
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 442bc2fc) -->

# A member can hide every channel type

`hideable` leaves `menuStructure` and `isChannelHideable` is gone: delete `hideable: false` from
`shared/config/config.default.ts`, and let each app query that picks a channel from a user's own menu order skip the
memberships they hid.

## What & why

A menu section could set `hideable: false`, which took the hide option off its rows and made the server refuse a hide
with `not_hideable`. The template never set it, and six files checked it. Hiding is the member's own view and they undo
it in the menu, so every channel type now allows it. `canMove` of `menu-rows.ts` is gone too: every menu row that is not
archived moves.

## Blast radius

An app whose `menuStructure` sets `hideable: false`. Its members can now hide that channel type, and the rows nested
under a hidden one leave the menu with it. Any other app does nothing. No database, cache or lens change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `shared/config/config.default.ts`: delete `hideable: false` from each `menuStructure` section.
2. Caught by the compiler. App code that calls `isChannelHideable` or `canMove` drops the check: a type can always be hidden, and a row moves unless it is `archived`.
3. Not caught by the compiler. A query that picks one channel of the formerly unhideable type for a user, such as the parent a new nested membership is filed under, adds `eq(membershipsTable.hidden, false)`. Without it the nested channel can land under a hidden row, where the menu does not show it.
4. Delete app tests that expect a 400 with `not_hideable`.

## Verify

```sh
pnpm check
pnpm test
```

For step 3, hide the only channel of that type as a member, then have the member join a channel nested under it: the new
row shows in the menu, under a parent that is not hidden.
