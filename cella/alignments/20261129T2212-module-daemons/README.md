---
breaking: false
clientCacheBump: false
grep: startJobsWorker
---

# A module declares the daemons a service runs

An app that edited `backend/src/lib/jobs-worker.ts` or `backend/src/main.api.ts` to start long-lived work of its own
moves each start into `daemons` on its module's `defineBackendModule`.

## What & why

`BackendModule.daemons` takes `{ service: 'api' | 'jobs', start }`, where `start` resolves to a stop. `startDaemons`
starts them in the API before its listeners and in the jobs worker after its queues, and their stops join each
service's shutdown. `startJobsWorker` resolves to the stop of its daemons, which the API calls for a worker it folds in
under `singleVM`.

## Blast radius

Not breaking: the member is optional and cella declares no daemon, so every service starts and stops as before. No
lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. For each start the app added to `startJobsWorker`, declare `{ service: 'jobs', start }` in `daemons` of the module that owns the work, with the start importing its code lazily.
2. For each start the app added to the API's `stops` in `main.api.ts`, declare `{ service: 'api', start }` the same way.
3. Revert `jobs-worker.ts` and `main.api.ts` to the template's text; the folded jobs worker's stop is in the template now.

## Verify

Start the API and the jobs worker, each on its own and folded under `singleVM`, and stop each with SIGTERM: every
daemon starts once per service it names and stops at the shutdown.

```sh
pnpm check
```
