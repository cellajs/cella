<!-- review:unreviewed -->
# Jobs

This page covers the jobs service on [pg-boss](https://github.com/timgit/pg-boss): declaring cron jobs, queues and daemons, the job store and operating it.

### TL;DR

Modules declare cron jobs and queues the way they declare routes. One jobs service per deployment runs the schedule and the template's queues, and the API only enqueues. The job store is a Postgres schema in the app's database: no broker to run.

## How it fits

The jobs service runs the work no request waits for.

```text
API process (producer)                 jobs service (supervisor)
  send('webhook.deliver', { id })        cron: one job per period per schedule
        │                                supervise: expiry, retries, retention
        ▼                                work: handlers of the declared queues
PostgreSQL schema pgboss  ◀──────────────────────┘
  queue · job · schedule · version
        ▲
        └── a consumer process works its own queues (SERVICE of its own)
```

## Declaring jobs and queues

You declare cron jobs and queues on `defineBackendModule`:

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

A cron job is `{ name, cron, run }`, with five cron fields in UTC. A rule that only deletes old rows is no job of its own: the nightly `retention` job runs it ([Data lifecycle](./ARCHITECTURE.md#data-lifecycle)). A cron job's runs follow four rules:

- One run per period. A missed period sends one catch-up job.
- A run that throws is logged, and the next period runs again.
- Two runs never overlap while each ends within its expiry, the time a run may stay active.
- Past its expiry, a second jobs process can start the next run beside the first.

If your job's runs must not overlap, have each run stop taking work before its expiry.

A queue takes pg-boss's queue options plus a `handler` and its `work` options. The jobs service runs the handler of every queue that has one. A queue without one belongs to a consumer process. Policy and partitioning are fixed at creation, and the jobs service updates the other options at every start.

To enqueue, call `send` on the process instance:

```ts
const boss = await getPgBoss('producer');
await boss.send('webhook.deliver', { endpointId, activityId }, { singletonKey: `${endpointId}:${activityId}` });
```

Send ids, never row bodies: the handler re-reads the row through the query the API uses.

## Daemons

A daemon is long-lived work that is neither a request nor a job: a loop, a listener or a child process. A module declares each with the service that runs it: `api` for every API process, `jobs` for the one jobs service. The service starts its daemons after its own start, in module registration order. At its shutdown it calls the stop each start resolved to. Under `singleVM` the API also stops the folded jobs service's daemons.

```ts
defineBackendModule({
  name: 'search-index',
  daemons: [{ service: 'jobs', start: async () => (await import('./index-writer')).startIndexWriter() }],
});
```

A start that throws fails the service's boot. Every service loads every module, so a start imports its code lazily.

## Roles and the store

Only the installer migrates the job store: every other process connects as `runtime_role`.

- **Installer**: the migrate companion. It installs or upgrades the schema and creates every declared queue over the maintenance connection. It refuses to start over a background migration that never completed or a queue table name pg-boss would not derive, and names each.
- **Producer**: the API. It only enqueues.
- **Consumer**: a process that works the queues declared without a handler.
- **Supervisor**: the jobs service, one per deployment: supervision, cron and the template's handlers.

`runtime_role` cannot delete or empty a queue. A queue is declared on its module, and the release creates it.

## Operating

The `jobs` component of `/health?depth=full` grades the scheduler and the queues, on the API and on the jobs service.

The component degrades when the scheduler stalls, a queue backs up or the last run of a cron job failed, and its reason names which. It never fails: jobs can wait minutes, and a deploy's switch must not wait on them.

You run index rebuilds, since the supervisor runs as `runtime_role`. For those and for recent failures, query the job store schema over the maintenance connection.

### Database connections

Every database pool of every process draws on the database's one `max_connections`, the job store's included. Pool maxima are ceilings, not footprints. The managed database's metrics show the real count. Shrink database pools before raising the limit: raising it restarts an instance that has no standby. You set a deployed service's pool size in its `env` in [description.yml](../infra/description.yml).
