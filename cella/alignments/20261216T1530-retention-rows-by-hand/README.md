---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appRetentionRecordLabels, retentionRecordLabels, RetentionRecordLabels, RetentionRowWording, recordOfPeriod, entitiesOfKind, cleanupWaitHours, lib/retention-schedule, retention.days_after, retention.at_anchor, retention.beyond_cap
---
<!-- review:unreviewed -->

# The privacy page's retention rows are written by hand

`legal-config.app.ts` exports `appRetentionRows` where it exported `appRetentionRecordLabels`: one row per kind of
personal data the app's own `appSweepRules` remove, with its days read from `appConfig.retention`. Every `null` entry goes.

## What & why

The "Full schedule" table built its rows in the browser from the backend's deletion rules, and a rule without a label
showed its internal name to users. `retentionRows` in `legal-config.ts` now lists the rows, and the generated tables stay
on the docs page. The three legal tables share `LegalTable` and `LegalCell` in `legal-tables.tsx`. The schedule helpers
moved from `~/lib/retention-schedule` to the docs module, their only reader.

## Blast radius

Breaking for every app: the template reads `appRetentionRows` from the app-owned file. An app without retention rules of
its own renames one empty export. No database or cache change, and no period changes.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `frontend/src/modules/legal/legal-config.app.ts`: replace `appRetentionRecordLabels` with `export const appRetentionRows: RetentionRow[] = [];` and import the type `RetentionRow`.
2. Caught by the compiler. Each entry that held a key becomes a row: `{ slug, data: '<the key>', removed: 'c:retention.days_after_creation', count: appConfig.retention.<period> }`. Take the period from the entry's rule in `appSweepRules`.
3. Not caught. Pick `removed` by what the rule's `anchor` counts from: `days_after_creation`, `days_after_last_change`, `days_after_completion`, `days_after_end`, `days_after_last_seen` or `days_after_delete`, or a key of the app's own in `common.app.json`.
4. Delete each entry that held `null`. A rule without a row stays off the page.
5. Not caught. Records of one kind with one period share a row, and a period that differs goes in `notes` with a sentence of its own.
6. Caught by the compiler. App code that read `recordOfPeriod('<key>')?.days` or `copyDays` reads `appConfig.retention.<key>` or `appConfig.retention.backupDays`.
7. An app that styled the three tables apart in `legal-tables.tsx` takes the template's file and makes the edit once, in `LegalTable`.
8. An app that reworded a removed `c:retention.*` key in `common.app.json` deletes it: `days_after`, `at_anchor`, `beyond_cap`, the plural forms of `cleanup_wait`, and the label of each record that had a shared row.
9. Set `lastUpdated` in the app's `privacy-text.tsx` when a row of its page came or went. No period changed, so no notice is owed.

## Verify

```sh
pnpm --filter frontend ts
pnpm check
```

Open `/legal/privacy#retention` and the full schedule: the rows about the app's own data are there, each with its days,
and no row names a table, a counter or a migration.
