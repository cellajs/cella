---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: initiateLtiLaunchLogin, lti-launches, isLtiContext, connections:create-lti-registration-link
---
<!-- review:unreviewed -->

# An LTI launch opens the tool's login URL, and LTI connections have their own path

`startLtiLaunch` returns the LTI tool's login URL and `initiateLtiLaunchLogin` is deleted. LTI connections moved to `/organizations/{organizationId}/lti-connections`, and `/tenants/{tenantId}/connections` lists and deletes SSO connections only.

## What & why

The login page only forwarded to the tool, which must accept a GET (1EdTech Security Framework 5.1.1.1). A tenant and its organization share one id, so two `connections` paths read one table. The registration link is `lti-connections:create-registration-link`. `deleteLtiConnection` takes `ltiConnectionId`. `listLtiInstallationTabs` no longer returns `archived` and `isLtiContext`, which no page read.

## Blast radius

No known app uses these names outside template files. Breaking for API clients that call the old paths, and for an installed LTI tool whose login URL accepts POST alone. `clientCacheVersion` rises by one. No database change.

## Run

No script: manual.

## Manual steps

1. Raise the app's own `clientCacheVersion` by one.
2. Caught by the compiler. Pass `ltiConnectionId` in the path of `deleteLtiConnection`, in app code and tests.
3. Caught by the compiler. A test that loads `/lti-launches/~initiate-login` reads the login fields from the query of the `url` that `startLtiLaunch` returns (`loginInitiationOf` in `backend/tests/lti-helpers.ts`).
4. An app that turned `has.ltiPlatform` on opens a tab of each installed LTI tool once.

## Verify

```sh
! git grep -nE 'initiateLtiLaunchLogin|lti-launches|isLtiContext' -- backend frontend
pnpm check
```
