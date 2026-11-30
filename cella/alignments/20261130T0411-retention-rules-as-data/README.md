---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appSweepRules, appPartitionConfigs, appRetentionSteps
generate: true
---

# Retention rules name their period, anchor and label

Each entry of `appSweepRules` and `appPartitionConfigs` in `backend/src/db/product-tables.ts`, and of `appRetentionSteps`
in `backend/src/db/app-retention-steps.ts`, now carries the label and the period the spec's `x-retention` schedule
states. A sweep rule's `aged` becomes a function of its period, a partition's `retention` string a `period` key, and a
step a `{ what, sql }` object.

## What & why

The rules of `apply_retention()` moved from `10-retention.migration.ts` into `backend/src/db/retention-rules.ts`, which
both the migration and `describeRetention()` read. A `SweepRule` holds `what`, `period` (an `appConfig.retention` key
or `null`), `anchor`, an optional `cap` and `aged({ after, cap })`. The SQL is rendered from the period the schedule
states, so the two cannot disagree.

## Blast radius

An app with an entry in any of the three lists: the typecheck names each. An app with three empty lists changes
nothing. `pnpm generate` writes a new side-effects migration: the template split its invitation and OIDC payload rules
into one rule per period. No lens, no `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. A sweep rule `{ table, aged: \`… < now() - ${days(retention.<key>)}\` }` becomes `{ table, what, period: '<key>', anchor, aged: ({ after }) => \`… < now() - ${after}\` }`; one bound to the row's own expiry takes `period: null`.
2. A rule that keeps a per-user cap names it in `cap` (an `appConfig.max*PerUser` key) with `anchor: 'cap'` and reads it as `({ cap }) => …`.
3. A rule with two periods (an `OR` of two ages) becomes two rules, one per period.
4. A partition entry's `retention: '<n> days'` becomes `period: '<key>'` plus `anchor` and `what`.
5. A step string becomes `{ what: '<the work in a few words>', sql: '<the statement>' }`.
6. Run `pnpm generate` for the new side-effects migration.

## Verify

```sh
pnpm --filter backend ts
pnpm --filter backend exec vitest run tests/retention-schedule.test.ts tests/retention-rules.test.ts tests/partition-parity.test.ts
pnpm generate
pnpm sdk
pnpm check
```
