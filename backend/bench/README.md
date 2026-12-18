<!-- review:reviewed by:flipvanhaaren (2026-12-13, 13acb68b) -->
# Bench

This page explains how to load-test the API, CDC and the Yjs relay with `pnpm cella bench`: the scenarios, their checks and their results.

### TL;DR

Bench load-tests your running development app with repeatable scenarios and reusable seed data. A run passes on what the stack did with the load, not on a laptop's speed: responses accepted, every written row recorded by CDC, counters still right. Latencies are saved and compared with the previous run, as trends.

## Prerequisites

A run measures the stack this checkout runs. Seed its database with `pnpm seed` and start the services with `pnpm dev`.

With `--isolated` you need none of them. The run then starts a testbed and stops it after: a copy of the app on a database and ports of its own. Its API leaves out the checks development runs on every answer, which production never runs. To hold a testbed for several runs, start it with `SKIP_AUTHORING_CHECKS=true pnpm testbed`: a run refuses one that still checks.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm cella bench` | Pick a scenario from a list |
| `pnpm cella bench <name>` | Run one scenario |
| `pnpm cella bench --all` | Run every scenario in turn, with a table at the end |
| `pnpm cella bench --all --short` | Smoke run of every scenario: one virtual user (VU) per role, no thresholds, no baselines |
| `pnpm cella bench <name> --isolated` | Run on a testbed, beside `pnpm dev` |
| `pnpm cella bench <name> --rtt 50` | Add a 50 ms network round trip to every request and stream |
| `pnpm cella bench --help` | The other flags |
| `pnpm --filter backend bench:seed` | Seed the bench data, cleaning first and vacuuming after |
| `pnpm --filter backend bench:teardown` | Remove all bench data but the baselines |

One run holds a stack at a time. A second run against the same stack stops and names the run that holds it.

## Scenarios

Each file in [scenarios](./scenarios/) asks one question of the stack, such as what the guard chain alone costs or how long until a reader holds an edit. Its `description` states the question, and its `checks` what a run must meet. `pnpm cella bench` lists them all.

## Writing a scenario

Copy [attachment-edit.ts](./scenarios/attachment-edit.ts) under a new name. Its `phases` say how many VUs start per second, and `vu` what each one does. New VUs arrive on schedule whether or not earlier ones are done, as visitors do. The types of `defineScenario` document every option. A scenario that needs rows of another table adds a seed ([bench seeds](./seeds/README.md)).

## Varying a run

To measure another amount of load, copy the scenario's file under a new name and override the value there:

```ts
run: (vu) => runReplay(vu, attachmentProduct, { ...scenarioSettings.replay, sizes: [1600] }),
```

The copy's runs compare only with each other. A value changed in [constants.ts](./constants.ts) would be compared with the runs before it.

The sync scenarios each drive the sync engine as its clients do, and `yjs-typing` an editor's connection to the relay, all on attachments. To run one on your app's own product, copy its file and pass the product's `BenchProduct` entry in place of `attachmentProduct`.

## Checks

Checks decide whether a run passes. A failed run is neither compared nor saved. Every run fails on too many rejected responses, and a scenario's `checks` add its own limits. Four checks compare the stack with what the scenario counted:

- **Activities.** `bench.rows_written` must match the activities CDC recorded in the bench organization.
- **Counts.** `bench.rows_created.<type>` minus `bench.rows_deleted.<type>` must equal the change in `channel_counters`.
- **Books.** A full run ends with the books check that `pnpm sync verify` runs: every counter must match its table.
- **Convergence.** A sync scenario forbids `bench.rows_diverged`: a row a client holds that differs from the database.

Your own scenario gets the first two once it counts the rows it writes, creates and deletes.

## Reading a run

A run prints where it is and what the last interval did:

```
attachment-edit · hold 50 · 14s/40s
  vus +250 ▸61 ✓310 ✗0 · 940 req/s · p50 6.2ms p95 31ms p99 58ms · 2xx 4,700 · bench.rows_written +4,700 · gen lag 3.1ms
```

- `+250` VUs started in the interval.
- `▸61` are running.
- `✓` completed and `✗` failed so far.
- Latencies are time to first byte.
- `gen lag` is the load generator's own event-loop delay.

The summary at the end has a row per endpoint, the scenario's own numbers, every check, the change from the last baseline and the path of the log.

## Baselines

A baseline shows whether a change made a scenario slower:

- A passing full run saves one. The next run compares its `primary` latency with it, by default the p95 response time.
- A run with `--rtt` compares only with runs of the same round trip, and an `--isolated` run only with testbed runs.
- After a CLI upgrade that changes what a run measures, the first full run writes a new baseline and compares with none.

## Interpreting results

Before you call a result a regression, weigh what else shapes it:

- **Auth and tenant transactions.** Writes are bound by the database pool and round trips, not handler CPU.
- **Development checks.** The dev stack checks every answer against its route's response schema, and a large answer pays most for it. A testbed does not.
- **Saturation.** `attachment-edit` and `page-load` saturate a laptop that also runs the stack. Their latencies then show queueing, not the endpoint.
- **Reader classes.** Part of the bench users hold a lesser organization role than the others ([bench users](./seeds/README.md#bench-users)). A range fetch is then answered once per class, not once for all.
- **Cost per row.** A run that counts the rows it writes reports the transactions and the WAL the database spent per row. Both hold everything the server did meanwhile, every reader's fetch and CDC's writes among them: compare them between runs of one scenario.
