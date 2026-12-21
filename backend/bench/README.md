<!-- review:reviewed by:flipvanhaaren (2026-12-13, 13acb68b) -->
# Bench

Load-test the API, CDC, and Yjs relay with `pnpm cella bench`: scenarios, checks, and baseline comparisons.

### TL;DR

Bench runs repeatable scenarios against your local stack using reusable seed data. Pass/fail depends on correctness under load, not laptop speed: accepted responses, CDC recording every written row, and accurate sync counters. Latencies are recorded and compared against the previous baseline as trends.

## Prerequisites

By default, a run targets the local stack started with `pnpm seed` and `pnpm dev`.

With `--isolated`, none of those need to be running. Bench starts a separate testbed (isolated database and ports) and stops it afterwards. The testbed API skips development response-schema validation (disabled in production). To reuse one testbed across runs, start it with `SKIP_AUTHORING_CHECKS=true pnpm testbed`; runs reject a testbed with authoring checks enabled.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm cella bench` | Pick a scenario from a list |
| `pnpm cella bench <name>` | Run one scenario |
| `pnpm cella bench --all` | Run every scenario in turn, ending with a summary table |
| `pnpm cella bench --all --short` | Smoke run: one virtual user (VU) per role, no thresholds, no baselines |
| `pnpm cella bench <name> --isolated` | Run on an isolated testbed alongside `pnpm dev` |
| `pnpm cella bench <name> --rtt 50` | Add a 50 ms network round trip to every request and stream |
| `pnpm cella bench --help` | List all flags |
| `pnpm --filter backend bench:seed` | Clean, seed bench data, and vacuum |
| `pnpm --filter backend bench:teardown` | Remove all bench data while keeping baselines |

Only one run can target a stack at a time. A second run against the same stack exits and prints the active run.

## Scenarios

Each file in [scenarios](./scenarios/) tests one workload, such as guard-chain overhead or reader propagation latency. Its `description` states the workload and `checks` defines pass criteria. Run `pnpm cella bench` to list all scenarios.

## Writing a scenario

Copy [attachment-edit.ts](./scenarios/attachment-edit.ts) under a new filename. `phases` sets how many VUs start per second (on schedule regardless of whether earlier VUs finished), and `vu` defines each VU's requests. `defineScenario` types document every option. Add a seed file ([bench seeds](./seeds/README.md)) if the scenario needs rows from another table.

## Varying a run

To measure a different load, copy the scenario file under a new name and override its settings there:

```ts
run: (vu) => runReplay(vu, attachmentProduct, { ...scenarioSettings.replay, sizes: [1600] }),
```

The copy compares baselines only with itself. Editing [constants.ts](./constants.ts) directly mixes new runs with old baselines.

Sync scenarios drive the sync engine like real clients, and `yjs-typing` drives an editor connection to the Yjs relay on attachments. To test an app-specific product, copy the scenario file and pass its `BenchProduct` entry instead of `attachmentProduct`.

## Checks

Checks decide whether a run passes; failed runs are neither compared nor saved. Every run fails if error responses exceed the threshold, and scenario `checks` add stricter limits. Four checks verify stack state against scenario counters:

- **Activities:** `bench.rows_written` must match the activities CDC recorded in the bench organization.
- **Counts:** `bench.rows_created.<type>` minus `bench.rows_deleted.<type>` must equal the delta in `channel_counters`.
- **Sync counters:** A full run finishes with the same counter check as `pnpm sync verify`: every counter must match its table.
- **Convergence:** Sync scenarios fail on any `bench.rows_diverged` (a row on a client differing from Postgres).

Custom scenarios get the first two checks automatically once they count written, created, and deleted rows.

## Reading a run

Progress prints per interval:

```
attachment-edit · hold 50 · 14s/40s
  vus +250 ▸61 ✓310 ✗0 · 940 req/s · p50 6.2ms p95 31ms p99 58ms · 2xx 4,700 · bench.rows_written +4,700 · gen lag 3.1ms
```

- `+250` VUs started in the interval; `▸61` active; `✓` completed and `✗` failed so far.
- Latencies measure time to first byte.
- `gen lag` is the load generator's own event-loop delay.

The end summary lists each endpoint, scenario metrics, check outcomes, baseline deltas, and the log path.

## Baselines

Baselines track latency regressions across runs:

- Each passing full run saves a baseline; the next run compares its `primary` latency (default p95) against it.
- Runs with `--rtt` compare only with the same RTT, and `--isolated` runs compare only with testbed runs.
- After a CLI upgrade that changes measurement behavior, the first full run writes a fresh baseline without comparing.

## Interpreting results

Weigh these factors before treating a delta as a regression:

- **Auth and tenant transactions:** Writes are bounded by database pool contention and round trips, not handler CPU.
- **Development checks:** The dev stack validates every response against its route schema, adding overhead proportional to payload size. Testbeds skip this validation.
- **Saturation:** `attachment-edit` and `page-load` saturate a laptop running the stack locally; latencies then reflect queueing rather than endpoint cost.
- **Reader classes:** Some bench users hold a lower organization role ([bench users](./seeds/README.md#bench-users)). Range fetches hit the range response cache (`sync.range_cache_hits`) once per permission class rather than once globally.
- **Cost per row:** Scenarios counting written rows report database transactions and WAL bytes per row. Both include concurrent server activity (reader fetches, CDC writes); compare them only across runs of the same scenario.
