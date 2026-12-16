---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: registerBenchSeed, insertSeedRows, pgArrayColumns, stack-sampler, BenchSeedContext
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 47918acd) -->

# Bench seeds and the stack sampler come from the CLI

An app's own `backend/bench/seeds/*.bench.ts` files default-export an array of seeds typed `BenchSeed` from
`@cellajs/cli/bench`, where they called `registerBenchSeed`. Its own calls of `insertSeedRows` take a table name, and
`pgArrayColumns` goes.

## What & why

`backend/bench/registry.ts`, `seed-utils.ts` and `stack-sampler.ts` are deleted: `@cellajs/cli/bench` exports
`loadBenchSeeds`, `clearBenchSeeds`, `writeBenchSeeds`, `insertSeedRows` and `startStackSampler`. Every app held a copy
of the same runner. A seed's context holds `now` and `pool`, without `db`. The seed writer reads generated and array
columns from the database.

## Blast radius

Breaking for an app with seed files of its own, or with its own caller of `insertSeedRows` or the sampler: the
typecheck names each site. No schema, API or cache change. An app with only the template's seed files gets the change
through the upgrade.

## Run

No script: manual.

## Manual steps

1. In each seed file of your own, replace `registerBenchSeed({ ... });` with `export default [{ ... }] satisfies BenchSeed[];` and import the type `BenchSeed` from `@cellajs/cli/bench`.
2. Delete `pgArrayColumns` from a table seed.
3. Change `insertSeedRows(pool, { table: 'tasks', ... }, rows)` to `insertSeedRows(pool, 'tasks', rows)`, imported from `@cellajs/cli/bench`.
4. A custom seed that read `db` from its context opens a connection of its own, as `seeds/organization.bench.ts` does.
5. A caller of `startStackSampler` passes a pool it ends itself, the database URL, the targets and the tables to count, and reads `dbSessions.sessionsByApplication` where it read `listeners`.

## Verify

```sh
pnpm cella bench get-me --isolated --short
pnpm check
```
