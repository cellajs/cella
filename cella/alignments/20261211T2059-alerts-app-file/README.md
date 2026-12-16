---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: alertsConfig, AlertConfigEntry
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, bd10226f) -->

# The app's alerts move to alerts.app.tsx

`frontend/src/alert-config.app.tsx` becomes `frontend/src/alerts.app.tsx`, its export `alertsConfig` becomes
`appAlerts`, and its list is typed `AppAlert[]` from `~/modules/common/alerter/alerter`. An app that edited the old
file moves it over the file the upgrade brings: until then the app shows the template's alerts.

## What & why

The file lists the app's global alerts, and `config` in this codebase names `appConfig`. It is now `alerts.app.tsx`,
still at the root of `frontend/src`, and exports `appAlerts`. `AlertConfigEntry` of `alert-banner.tsx` is gone:
`AppAlert` of `alerter.tsx` types a banner entry and a `component` entry alike, and the alerter reads the list as the
app typed it.

## Blast radius

Every app that edited `alert-config.app.tsx`. The upgrade keeps that file, which nothing reads any more, and brings
the template's `alerts.app.tsx` beside it: the app compiles and shows the template's alerts. An unedited copy follows
the rename by itself. No database or cache change.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Where `frontend/src/alert-config.app.tsx` still exists, run `git mv -f frontend/src/alert-config.app.tsx frontend/src/alerts.app.tsx`: the app's list replaces the template's.
2. Caught by the compiler after step 1. In `alerts.app.tsx`, export the list as `appAlerts`.
3. Caught by the compiler, which reports an untyped list in `alerter.tsx`. Type the list `AppAlert[]`, imported from `~/modules/common/alerter/alerter`, where it was `AlertConfigEntry[]` or untyped; a `component` entry then needs no `as const` on its `modes`.

## Verify

```sh
test ! -e frontend/src/alert-config.app.tsx
! git grep -nE "alertsConfig|AlertConfigEntry" -- frontend/src
pnpm check
```

Then open the app: an alert of the app's own list shows in a layout its `modes` name.
