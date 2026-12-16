---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c9df8dfd) -->

# The invite form moves to user/invite

The invite form's ten files move from `frontend/src/modules/user/` to `frontend/src/modules/user/invite/` under the same
names. App code that imports one of them, such as `openInviteDialog` from `~/modules/user/invite-users`, takes the new
path.

## What & why

The user module held 27 files in its root, 11 of them the invite form's. Into `invite/` go `invite-users`,
`invite-fields`, `invite-groups`, `invite-submit`, `invite-result`, `invite-text`, `use-invite-check`,
`use-invite-list`, `user-combobox` and `decline-hold`. `invite-text.test.ts` moves to `user/tests/`. No export is renamed.

## Blast radius

An app whose own files import one of the ten. The upgrade moves the files themselves, with the app's edits to them. No
database or cache change.

## Run

No script: manual.

## Manual steps

1. Re-point the app's own imports, and any `vi.mock` path, which the compiler does not check:

```sh
git grep -lE "modules/user/(invite-|use-invite-|user-combobox|decline-hold)" -- frontend/src | xargs perl -pi -e 's{~/modules/user/(invite-(?:users|fields|groups|submit|result|text)|use-invite-(?:check|list)|user-combobox|decline-hold)(?=["\x27])}{~/modules/user/invite/$1}g'
```

## Verify

```sh
! git grep -nE "modules/user/(invite-|use-invite-|user-combobox|decline-hold)" -- frontend/src
pnpm check
```
