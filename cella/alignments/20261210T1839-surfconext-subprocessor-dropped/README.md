---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: surfconext
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, f670b2bb) -->

# SURFconext leaves the template's subprocessors

An app that signs in through the `surfconext` federation lists SURFconext itself in `appSubprocessors` of
`frontend/src/modules/legal/legal-config.app.ts`: the template's list no longer holds it.

## What & why

`templateSubprocessors` in `frontend/src/modules/legal/legal-config.ts` dropped its `surfconext` entry and the
`processorInUse` gate that showed it while `sso` was on and `appConfig.federations` held `surfconext`. The template
never runs that federation in production, and an app that does names its own processors.

## Blast radius

Apps with `surfconext` in `appConfig.federations`: their privacy page loses the SURFconext row until they add it.
Other apps are unaffected. No database, cache or lens change.

## Run

No script: manual.

## Manual steps

1. An app with `surfconext` in `appConfig.federations`: add this entry to `appSubprocessors`: `{ slug: 'surfconext', name: 'SURFconext', legalName: 'SURF B.V.', website: 'https://www.surf.nl/en/services/surfconext', servicesProvided: ['Sign-in through your institution'], categoriesOfPersonalData: ['Names', 'email addresses', 'institution and role there', 'identifiers'], country: 'Netherlands' }`.

## Verify

```sh
git grep -n "slug: 'surfconext'" -- frontend/src/modules/legal   # one hit when the app uses the federation
pnpm check
```
