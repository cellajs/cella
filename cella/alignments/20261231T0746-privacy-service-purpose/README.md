---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: user and organization ids
---
<!-- review:unreviewed -->

# The privacy policy says what the app is for

Every app adds `export const servicePurpose` to its `legal-config.app.ts`: one or two full sentences that say what
people use the app for. It takes the template's privacy and terms text unchanged wherever that text is true of the app.

## What & why

The GDPR ties personal data to a stated purpose, and the "Contract" legal basis covers only what the service needs.
The policy never said what the service does. "Data we process" now opens with `servicePurpose`. The paragraph about
monitoring reports is gone: the Monitoring row and the cookies section hold its facts.

One shared legal text is one text to review. An app's own copy misses each later correction.

## Blast radius

Every app: its own `legal-config.app.ts` lacks the export, so the typecheck fails until it is added. No database,
cache or API change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `frontend/src/modules/legal/legal-config.app.ts`: add `servicePurpose`. Describe the service in plain words, without the marketing copy of `appConfig.description`, and check that each purpose in the data table follows from it.
2. Not caught by the compiler. In the same file, an entry of `appSubprocessors` with `monitoring: true` that lists `user and organization ids` lists `user id, role and organization id`: request reports carry the person's role in the organization.
3. Not caught by the compiler. Take upstream's `privacy-text.tsx`, `terms-text.tsx` and `legal-config.ts` in `frontend/src/modules/legal/` unchanged: no pin and no `// fork:` edit. Move what only this app does to `legal-config.app.ts` (`appSubprocessors`, `appDataTypes`, `appPrivacyText`, `appRetentionRows`).
4. Not caught by the compiler. Read both texts once as this app. Report a sentence that is untrue of it, or a term it lacks, to the template: the terms have no app file. Keep an edit of the app's own only until the template covers it, and list it in the upgrade PR.

## Verify

Open the privacy policy and expect "Data we process" to start with the app's own sentence. The diff against the
upgrade's upstream commit prints nothing, or only the edits the upgrade PR lists.

```sh
git diff --stat <upstream> -- frontend/src/modules/legal/privacy-text.tsx frontend/src/modules/legal/terms-text.tsx frontend/src/modules/legal/legal-config.ts
pnpm check
```
