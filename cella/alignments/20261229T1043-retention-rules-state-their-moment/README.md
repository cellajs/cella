---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A retention rule states its moment once, as SQL

Each rule of `appSweepRules` replaces `anchor` and `aged` with `since`, the SQL of the moment its period counts from, and an optional `where`. Each entry of `appRetentionSteps` is the SQL statement itself.

## What & why

`anchor` was a label written beside the SQL that already held the moment, and nothing compared the two. `RetentionAnchor`, its 16 labels and the locale keys `retention_anchor.*` are gone: the job builds its condition from `since`, `period` and `where`, and the docs page shows `since`. Also gone: `cap` and `RetentionCap`, `RetentionStep`, and `anchor`, `cap` and `steps` in the OpenAPI document's `x-retention`. A value of `lifecyclePeriods` is the period's key itself.

## Blast radius

An app with rules in `appSweepRules` or statements in `appRetentionSteps`. The nightly SQL of the template stays the same but for one rule: an account an LTI member import made ages from its own `created_at`, which the import writes with its identity's. No database, wire or cache change.

## Run

No script: manual. This converts each rule whose `aged` calls a helper with one column, such as `aged: agedFrom('day')`:

```sh
perl -0pi -e "s/\banchor: '\w+',(\s*)aged: \w+\((['\"])([^'\"]+)\2\)/since: '\$3'/g" <files>
```

## Manual steps

1. Caught by the compiler. Rewrite each other rule: what `aged` compares with `now() - ${after}` becomes `since`, its other conditions become `where`. Delete a helper that is left without a caller.
2. Caught by the compiler. Delete `period: null`: a rule without `period` takes a row at `since` itself, and a rule with `where` alone goes by the row's state.
3. A wait on top of the period goes into the moment: `since: "received_at + interval '1 day'"`.
4. Caught by the compiler. A rule with `cap` reads the number from `appConfig` in its `where`.
5. Caught by the compiler. Each entry of `appRetentionSteps` becomes its `sql`, with `what` as a comment above it. Code that runs a step passes the step where it passed `step.sql`.
6. Caught by the compiler. Read `lifecyclePeriods.tombstone` where the app read `lifecyclePeriods.tombstone.period`.
7. A test that ages an account an LTI member import made dates `actors.created_at`.

## Verify

```sh
pnpm sdk
pnpm --filter backend test tests/retention-rules.test.ts tests/retention-schedule.test.ts
pnpm check
```
