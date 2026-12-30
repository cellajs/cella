---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: ltiFrameAncestors, inactiveAccountDays, findInactiveAccountIds
---
<!-- review:unreviewed -->

# What an app stores of people who arrive through LTI, and for how long

An app adds `ltiImportedRoles` and `ltiNamedRoles` to its config and `inactiveLtiAccountDays` to `appConfig.retention`. From then on the nightly run deletes an account that opens the app only through LTI once its holder was away that long.

## What & why

`ltiImportedRoles` lists the roles a member import adds before the person opens the app, and `ltiNamedRoles` the roles whose name the app stores. The registration, the platform's tile in organization settings and the privacy page read both lists. `retention.inactiveLtiAccountDays` ends an LTI-only account with its memberships, unless one of them administers a channel. Until now such an account stayed as long as its organization: a deleted course left the organization membership, and an account with a membership never counted as inactive.

## Blast radius

Every app compiles only with the three additions. With `lti` enabled, the first nightly run deletes each LTI-only account that was away longer than the period. What it wrote stays, credited to a deleted user. An app that names no role asks a platform for no name from its next registration on. An existing connection keeps what it asked for, and the app drops the name on arrival. No database change.

## Run

No script: manual.

## Manual steps

1. In `shared/config/config.default.ts`, copy `ltiImportedRoles`, `ltiNamedRoles` and the `roles` import from the template's file, beside `ltiFrameAncestors`. `roles.all` is what imports and launches did before. List fewer roles to leave people out of imports or to store no name for them, for example `['staff'] as readonly (typeof roles.all)[number][]`.
2. Set `inactiveLtiAccountDays` in `appConfig.retention`. The template has 730, the same as `inactiveAccountDays`. An app whose LTI people create nothing can take a shorter period.
3. With `lti` enabled, tell users before the deploy: the privacy policy promises notice of a material change.

## Verify

```sh
pnpm sdk
pnpm --filter backend test tests/retention-rules.test.ts tests/lti-member-import.test.ts tests/lti-tool-launch.test.ts tests/lti-registration.test.ts
pnpm check
```
