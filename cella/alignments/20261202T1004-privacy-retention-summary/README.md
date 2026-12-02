---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: copyDays, retention.before_removal
---

# The privacy page states retention in sentences, over a folded schedule

`RetentionTable` is gone: an app's `privacy-text.tsx` renders `<RetentionSummary />` and `<RetentionSchedule />` in its
`retention` section and drops the backups paragraph under the old table. An app with periods of its own that a person
would look for adds a sentence for each, its number read from the schedule.

## What & why

"How long we keep data" was a table of 20 rows and four columns, a quarter of the privacy page. `RetentionSummary` in
`legal-tables.tsx` now states the periods a person asks about in six sentences (`c:retention.summary_*`), and
`RetentionSchedule` holds every record in a closed "Full schedule" disclosure with two columns. The last-copy column
became the backups sentence, and `c:retention.before_removal` is gone.

## Blast radius

An app whose `privacy-text.tsx` kept the template's retention section gets the change through the merge. One that
rewrote that section fails the typecheck on `RetentionTable`. An app with retention rules of its own decides which of
their periods its summary states. No database, no lens.

## Run

No script: manual.

## Manual steps

1. In the app's `privacy-text.tsx`, replace `<RetentionTable />` and the backups paragraph under it with `<RetentionSummary />` and `<RetentionSchedule />`, and drop the `copyDays` import.
2. For each record of the app's own retention rules, ask whether a person would look for its period; if so, add a sentence under `<RetentionSummary />` in the privacy text, as a paragraph or a list of the app's own.
3. Read that sentence's number with `recordOfPeriod('<key>')?.days` from `~/lib/retention-schedule`, never type it, and leave the sentence out while the record is absent.
4. Keep the record in `retentionRecordLabels` as well: the schedule lists every record, the summary only what people ask about.
5. To word a template sentence differently, override its `c:retention.summary_*` key in `app.json` with its `<strong>` subject and its slots; delete an override of `c:retention.before_removal`.
6. A legal table of the app's own that outgrew a screen takes the same form: sentences for what a person asks, then the table in a `Collapsible` whose `CollapsibleContent` is `hiddenUntilFound`, which the browser's page search opens.
7. Set `lastUpdated` in the privacy text; no period changed, and the notice of a material change is not owed.
8. Open `/legal/privacy#retention` at phone width: the sentences, then a closed "Full schedule" that opens on a tap and on a page search for a record's name.

## Verify

```sh
pnpm --filter frontend ts
pnpm check
```
