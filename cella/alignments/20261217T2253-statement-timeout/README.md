---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: DATABASE_CLIENT_DEADLINE_MS, clientDeadlineMs
---
<!-- review:unreviewed -->

# The database ends a statement after 30 seconds

`DATABASE_CLIENT_DEADLINE_MS` is gone. `DATABASE_STATEMENT_TIMEOUT_MS` sets one limit for a statement, a wait for a lock and an idle transaction of the runtime pool. It is 30 s unless a service sets another value, and `0` sets none.

## What & why

The runtime pool had no limit on the server. A few statements stuck behind a lock used up the pool, and every other request failed. The client had a deadline of its own and asked the server about each late statement: a second mechanism for the same wish.

The server now ends the statement, and the client ends a connection left unanswered 5 s longer, which only a frozen server causes. A statement that ran past 30 s used to finish. It now fails with SQLSTATE 57014, which the API answers as a 500.

The tenant removal runs on the maintenance pool, as the retention job does: a large tenant takes longer to delete.

## Blast radius

App code that runs one statement for over 30 s on the runtime pool, or keeps a transaction open while it waits for something else. A job is the likely place. On a jobs service of its own nothing changes: it sets `0`. Under `singleVM` a folded job shares the backend's pool and its 30 s.

## Run

No script: manual.

## Manual steps

1. In `cella/infra/description.app.yml`, rename `DATABASE_CLIENT_DEADLINE_MS` to `DATABASE_STATEMENT_TIMEOUT_MS` where a service keeps a value of its own, and remove it where the value is `30000`.
2. Read each job and import of the app for a statement that can run long on `baseDb` or in a tenant transaction. Split it into batches, or run it through `getMaintenanceDb` and list the file in the owner override of `biome.jsonc`. The owner passes RLS: such a statement names its tenant itself.
3. Move a wait for storage or another service out of the transaction.
4. A call of `createPgConnection` with `clientDeadlineMs` passes `sessionTimeouts`: the client derives its deadline from `statementMs`.

## Verify

```sh
grep -rn "DATABASE_CLIENT_DEADLINE_MS" cella/infra backend .env.example   # no hit
pnpm check
```

A developer who stops in a debugger inside a transaction for over 30 s sets `DATABASE_STATEMENT_TIMEOUT_MS=0` in `.env`.
