---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: lti_installation_disabled, lti_channel_type_not_allowed, lti_channel_type_holds_no_tabs, lti_deployment_unknown, deploymentIds, maxLtiDeployments, addLtiDeployment, ltiServiceScope, accessScopeOfLtiService, ltiToolScopes, ltiTabTypeRefusal, maxContextsPerHour, recordLtiImportWaiting, countLtiImportsSince, planLtiContextChannel, storedLtiContextChannel, listLtiResourceLinksQuerySchema, listLtiTabsQuerySchema, launchCustom, waiting, privateJwk
generate: true
---

# LTI tabs speak one closure vocabulary, and records nobody read are gone

A tab's `refusal` and the errors of placing or switching on a tab are the closures of `ltiTabClosures`. Resource
links lose `custom` and a stored `title` (the response's `title` is the LTI tool's name), connections lose
`config.deploymentIds`, `lti_contexts` loses `types`, and every LTI connection must hold a key. App code that reads
any of these, `lti-service-scopes.ts` or the hourly import budget follows.

## What & why

Three vocabularies said why a tab does not open or cannot be placed: one (`lti_tab_switched_off`,
`lti_installation_not_active`, `lti_tab_type_holds_no_tabs`, `lti_tab_type_not_allowed`, `lti_tab_channel_archived`)
stays. The scope registry became `ltiNrps.accessScope`. Recorded deployments, the hourly import budget with its
`waiting` issue, the NRPS token cache and resource link options no caller passed had no reader that needed them.

## Blast radius

Every app with LTI on: the SDK enum, the error keys and two columns change; `pnpm generate` drops
`lti_contexts.types`, `lti_resource_links.title` and `.custom` and adds the key to `connections_kind_check`. An app
that never touched LTI code only migrates.

## Run

No script: manual.

## Manual steps

1. Before migrating, delete LTI connections without a key, which releases 0.47.0 to 0.48.0 made: `DELETE FROM connections WHERE kind = 'lti' AND private_jwk IS NULL;`. The migration fails while one is left. Register those platforms again (step 13 of `20261119T1056-lti-nrps`).
2. Caught by the compiler. Replace `lti_installation_disabled` with `lti_installation_not_active`, `lti_channel_type_not_allowed` with `lti_tab_type_not_allowed` and `lti_channel_type_holds_no_tabs` with `lti_tab_type_holds_no_tabs`, in code and in `appError.json` overrides; drop `lti_deployment_unknown`. Placing a waiting LTI tool now refuses `lti_installation_not_active`.
3. Caught by the compiler. Drop `title` and `custom` from `createLtiResourceLink` and `updateLtiResourceLink` bodies, `custom` from reads of `LtiResourceLink`, and read a tab row's name from `name` (its `resourceLink` has no `title`).
4. Caught by the compiler. Replace `ltiServiceScope` and `accessScopeOfLtiService` (`lti-service-scopes.ts` is gone) and `ltiToolScopes` with `ltiNrps.scope` and `ltiNrps.accessScope`, and `ltiTabTypeRefusal` with `ltiTabClosure` or `assertLtiTabOpens`.
5. Caught by the compiler. Drop reads of `config.deploymentIds`, `maxLtiDeployments`, `addLtiDeployment`, `maxContextsPerHour`, `countLtiImportsSince`, `recordLtiImportWaiting`, the `retry` option of `importLtiMembersOp`, the second argument of `requestLtiMemberImport` and of `launchCustom`, and `types` in `upsertLtiContext` values. Find an installation by the connection's client id (`findLtiInstallationByClient`).
6. Caught by the compiler. Rename `listLtiResourceLinksQuerySchema` and `listLtiTabsQuerySchema` to `listLtiChannelTabsQuerySchema`.
7. Not caught by the compiler. An import issue `waiting` no longer comes: drop it from app UI. An embedded session refused outside its browser answers `embedded_session_missing`.
8. Run `pnpm generate` and `pnpm sdk`.

## Verify

```sh
pnpm generate
pnpm sdk
pnpm check
```
