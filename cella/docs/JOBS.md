<!-- review:unreviewed -->
# Jobs

This page covers the jobs service on [pg-boss](https://github.com/timgit/pg-boss): declaring cron jobs, queues, and daemons, plus operating the job store.

### TL;DR

Modules declare cron jobs and queues alongside their routes. One jobs service per deployment runs schedules and template queues, while the API only enqueues. Jobs live in the `pgboss` schema inside Postgres, with no separate broker required.

## How it fits

```text
API process (producer)                 jobs service (supervisor)
  send('webhook.deliver', { id })        cron: scheduled jobs (UTC)
        │                                supervise: expiry, retries, retention
        ▼                                work: declared queue handlers
PostgreSQL schema pgboss  ◀──────────────────────┘
  queue · job · schedule · version
        ▲
        └── dedicated consumer process (own SERVICE) for handlerless queues
```

## Declaring jobs and queues

Declare cron jobs and queues in `defineBackendModule`:

```ts
defineBackendModule({
  name: 'notifications',
  jobs: [{ name: 'notification-digest', cron: '0 * * * *', run: () => runDigest() }],
  queues: [
    { name: 'webhook.deliver', policy: 'stately', retryLimit: 0, deadLetter: 'webhook.deliver.dead', handler: deliver },
    { name: 'webhook.deliver.dead', retentionSeconds: 7 * 24 * 3600 },
  ],
});
```

- **Cron jobs (`{ name, cron, run }`):** 5-field UTC schedule. Row-deletion sweeps belong in the nightly retention job instead ([Data lifecycle](./ARCHITECTURE.md#data-lifecycle)). Missed periods trigger one catch-up run, thrown errors log without stopping future runs, and runs never overlap while finishing before their expiry (if overlap is unsafe, stop accepting work before expiry).
- **Queues:** Accept pg-boss queue options plus an optional `handler` and `work` options. Queues with a handler run on the jobs service; handlerless queues belong to a dedicated consumer process. Queue `policy` and partitioning are fixed at creation; other options update on startup.

Enqueue from any producer process. Always pass IDs, never row bodies (handlers re-read through normal API queries):

```ts
const boss = await getPgBoss('producer');
await boss.send('webhook.deliver', { endpointId, activityId }, { singletonKey: `${endpointId}:${activityId}` });
```

## Daemons

Daemons handle long-lived background work (loops, listeners, child processes) scoped to `api` (every API process) or `jobs` (the single jobs service). They start after service boot in module registration order, shut down cleanly via their returned stop callback (including folded jobs daemons under `singleVM`), and fail boot if `start` throws. Always import daemon code lazily because every service loads every module:

```ts
defineBackendModule({
  name: 'search-index',
  daemons: [{ service: 'jobs', start: async () => (await import('./index-writer')).startIndexWriter() }],
});
```

## Roles and the store

Only the **Installer** (the migrate companion over the maintenance connection) creates or migrates the `pgboss` schema and declared queues. It aborts startup on incomplete background migrations or invalid queue table names. Every other process connects as `runtime_role` (which cannot delete/empty queues or rebuild indexes):

- **Producer:** API processes (enqueue only).
- **Consumer:** Dedicated process running handlerless queues.
- **Supervisor:** Single jobs service per deployment (cron, supervision, and template queue handlers).

## Operating

The `jobs` component in `/health?depth=full` ([Health endpoints](./OTEL.md#health-endpoints)) degrades when the scheduler stalls, a queue backs up, or the last cron run failed, but **never** fails deploys (`unhealthy`). Query `pgboss` over the maintenance connection to inspect failures or run index rebuilds.

### Database connections

Every service's DB pool (including pg-boss) shares Postgres's `max_connections` ceiling. Configure pool sizes in `env` inside [description.yml](../infra/description.yml), and shrink pool ceilings before raising `max_connections` (raising it restarts single-node managed databases).
