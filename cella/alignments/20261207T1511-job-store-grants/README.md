---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: deleteAllJobs, deleteQueue, createQueue, ensureQueues, job_table_run, bam
generate: true
---

# The runtime role cannot empty, delete or reshape a job queue

Run `pnpm generate` after the upgrade, then move any runtime call of `deleteAllJobs`, `deleteQueue` or a partitioned
`createQueue` into the release: the runtime role now answers each with a permission error. Declare the queue on its
module, and the job store installer creates it. A release refuses to install while `bam` holds a command not
completed or a queue's `table_name` is not one pg-boss derives.

## What & why

`jobsGrantsSql` revokes TRUNCATE on the job store, every write on `bam`, DELETE on `queue`, UPDATE of its `name`,
`policy`, `partition` and `table_name`, and EXECUTE on every pg-boss function but `job_now` and `create_queue`, then
checks the result. The jobs worker no longer calls `ensureQueues`. Why: the installer runs `bam` commands and
formats `table_name` into DDL as the owner, and runtime SQL could plant statements there.

## Blast radius

Breaking for an app whose runtime code or tests create, delete or empty queues through a runtime connection. Touches
the database through the side-effects migration. No lens, no cache bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.
2. Declare on its module each queue an app creates at runtime, so the release creates it.
3. In a test, create, delete and empty queues through a pg-boss instance on the admin connection.

## Verify

```sh
pnpm generate
pnpm check
pnpm --filter backend exec cross-env TEST_MODE=full vitest run tests/integration/jobs-store.test.ts
```

`pnpm migrate` then ends with `Job store ready`; a runtime-role `TRUNCATE pgboss.job_common` answers `permission denied`.
