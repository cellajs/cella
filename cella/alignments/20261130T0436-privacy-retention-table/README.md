---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: retentionPeriod, retention.backupDays, retention.demoTenantDays
---

# The privacy page states retention in a table of its own

`SharedDataType.retentionPeriod` is gone: an app deletes it from each `sharedDataTypes` entry in its
`frontend/src/modules/marketing/legal/legal-config.ts`, moves a processor's own period to `retention` on its
`subprocessors` entry, adds the `retention` section and words the records of its own retention rules in
`retentionRecordLabels`.

## What & why

The privacy page renders a section "How long we keep data" from the spec's `x-retention` (`RetentionTable` in
`legal-tables.tsx`, read through `virtual:retention-schedule`), with a row per entity kind and per record. Typed
periods drifted from the code that applies them; the numbers now come from the schedule alone. The processed-data table
drops its Retention column.

## Blast radius

Every app owns the marketing module, `legal-types.ts` included, so its `SharedDataType` keeps `retentionPeriod` and the
typecheck names nothing: the grep lists each use. An app with its own `privacy-text.tsx`
adds the section by hand. An app that never customized the legal pages changes nothing. No database, no lens.

## Run

No script: manual.

## Manual steps

1. Delete `retentionPeriod` from `SharedDataType` in `legal-types.ts` and from every `sharedDataTypes` entry in `legal-config.ts`.
2. Add `{ id: 'retention', label: 'How long we keep data' }` after `how-we-use-data` in `legalConfig.privacy.sections`.
3. A processor period that was a `retentionPeriod` line (such as email delivery logs) becomes `retention: { what, days }` on that processor's `subprocessors` entry, which the subprocessors table shows.
4. An app that signs in through SURFconext copies the template's `surfconext` subprocessor and `institution_sign_in` entries with the filters that show them only while `sso` is on.
5. Copy `retentionRecordLabels` from the template's `legal-config.ts`, then add each record of the app's own retention rules by its `what`: a `c:` key in `shared/locales/en/app.json` when it holds personal data, `null` when it does not.
6. An app with its own `privacy-text.tsx`: add `<LegalSection subject="privacy" id="retention">` with `<RetentionTable />` and the backups paragraph (`copyDays` from `~/lib/retention-schedule`) after `how-we-use-data`, and drop the periods typed into its text.
7. To word a row differently, override its `c:retention.*` key in `app.json`; never type a number of days into a key.
8. Open `/legal/privacy` and compare the table with the app's `appConfig.retention`, then date the policy and give the notice it promises when a period went up.

## Verify

```sh
pnpm --filter frontend ts
pnpm check
```
