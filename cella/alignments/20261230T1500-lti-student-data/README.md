---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: ltiContextRole, inactiveAccountDays, findInactiveAccountIds
---
<!-- review:unreviewed -->

# What an app stores of people who arrive through LTI, and for how long

An app adds `ltiImportsRole` and `ltiKeepsName` to its `backend/src/lti.app.ts` and `inactiveLtiAccountDays` to `appConfig.retention`. From then on the nightly run deletes an account that opens the app only through LTI once its holder was away that long.

## What & why

An app can leave a role out of member imports (`ltiImportsRole`) and store no name for it (`ltiKeepsName`). `retention.inactiveLtiAccountDays` ends an LTI-only account with its memberships, unless one of them administers a channel. Until now such an account stayed as long as its organization: a deleted course left the organization membership, and an account with a membership never counted as inactive.

## Blast radius

Every app compiles only with the three additions. With `lti` enabled, the first nightly run deletes each LTI-only account that was away longer than the period. What it wrote stays, credited to a deleted user. No database change.

## Run

No script: manual.

## Manual steps

1. Copy `ltiImportsRole` and `ltiKeepsName` from the template's `backend/src/lti.app.ts`. The template's versions return `true` for every role, which is what imports and launches did before.
2. Set `inactiveLtiAccountDays` in `appConfig.retention`. The template has 730, the same as `inactiveAccountDays`; an app whose LTI people create nothing can take a shorter period.
3. With `lti` enabled, tell users before the deploy: the privacy policy promises notice of a material change.

## Verify

```sh
pnpm sdk
pnpm --filter backend test tests/retention-rules.test.ts tests/lti-member-import.test.ts tests/lti-tool-launch.test.ts
pnpm check
```
