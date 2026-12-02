---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: copyDays, retention.before_removal, retention.account_removed, retention.tenant_hold, retention.product_hold
---

# The privacy page states retention in sentences, over a folded schedule of merged rows

`RetentionTable` is gone: an app's `privacy-text.tsx` renders `<RetentionSummary />` and `<RetentionSchedule />` in its
`retention` section and drops the backups paragraph under the old table, and its `legal-config.ts` exports `retentionRows`.
An app with retention rules of its own gives each record a row, or a place in a merged row, and a sentence where a
person would look for its period.

## What & why

"How long we keep data" was a table of 20 rows and four columns, a quarter of the privacy page. `RetentionSummary` in
`legal-tables.tsx` now states the periods a person asks about in six sentences (`c:retention.summary_*`).
`RetentionSchedule` holds every record in a closed "Full schedule" disclosure of ten rows and two columns: `retentionRows`
in `legal-config.ts` names the records a row states together. The last-copy column became the backups sentence.

## Blast radius

An app whose `privacy-text.tsx` and `legal-config.ts` kept the template's retention parts gets the change through the
merge. One that rewrote them fails the typecheck on `RetentionTable` or `retentionRows`. An app with retention rules of
its own words their records. No database, no lens.

## Run

No script: manual.

## Manual steps

1. In the app's `privacy-text.tsx`, replace `<RetentionTable />` and the backups paragraph under it with `<RetentionSummary />` and `<RetentionSchedule />`, and drop the `copyDays` import.
2. Copy `retentionRows` and the `RetentionRowWording` type from the template's `legal-config.ts` and `legal-types.ts` when the merge left them out.
3. A record of the app's own retention rules keeps a row of its own through `retentionRecordLabels`, or joins a row of `retentionRows`: under `records` while it shares that row's period, under `notes` with a sentence that takes its days as `count`.
4. A merged row forms only while all its `records` share one period: after changing a period in `appConfig.retention`, open the schedule and see which rows stand apart.
5. For each record of the app's own, ask whether a person would look for its period; if so, add a sentence under `<RetentionSummary />` in the privacy text, as a paragraph or a list of the app's own.
6. Read that sentence's number with `recordOfPeriod('<key>')?.days` from `~/lib/retention-schedule`, never type it, and leave the sentence out while the record is absent.
7. Reword an `app.json` override of `c:retention.account_removed`, `c:retention.tenant_hold` or `c:retention.product_hold` after the template's new text, which names what it is about, and delete one of `c:retention.before_removal`.
8. To word a template sentence differently, override its `c:retention.summary_*` key in `app.json` with its `<strong>` subject and its slots.
9. A legal table of the app's own that outgrew a screen takes the same form: sentences for what a person asks, then the table in a `Collapsible` whose `CollapsibleContent` is `hiddenUntilFound`, which the browser's page search opens.
10. Set `lastUpdated` in the privacy text; no period changed, and the notice of a material change is not owed.
11. Open `/legal/privacy#retention` at phone width: the sentences, then a closed "Full schedule" that opens on a tap and on a page search for a record's name.

## Verify

```sh
pnpm --filter frontend ts
pnpm check
```
