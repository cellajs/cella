---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: deletedItemsDays, writeTransaction, setServiceActor, ctx.var.db.insert, ctx.var.db.update, ctx.var.db.delete, activitiesTable, securityEvents
generate: true
---

# Activities record who wrote a change, and security events

An activity now records the source, actor, proof, request and trace of the write that made it, and the API records
security events (sign-ins, MFA, step-ups, refused requests) as activities of their own. An app runs its own writes
of tracked tables outside a tenant transaction through `writeTransaction`, passes a proof to `setServiceActor`, and
reads `action` and `tableName` as nullable.

## What & why

The API opens each write transaction with an `activity-context` message, which the CDC worker records with each change
of it; `recordSecurityEvent` emits a message outside any transaction. `activities` gains `category`, `outcome`, `source`,
`proof_type`, `proof_id`, `request_id`, `trace_id`, `context`, `changes` and `details`. A device away now starts over
after `deletedItemsDays` less 30 days. The point: an audit trail that names who acted, with which proof.

## Blast radius

Every app: `pnpm generate` adds the columns. Old rows read `category: 'content'` and `source: 'legacy'`, and every
row ages out at `activityDays`. No SDK, stream or client cache shape changes; no lens.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: the new `activities` columns.
2. `deletedItemsDays` no longer has to exceed `activityDays` + 30, but now sets how long a device may stay away: keep it well above 30 days.
3. A write of the app's own to a tracked table (a channel or resource table on `ctx.var.db`, or its own query on a template table) outside a tenant transaction goes through `writeTransaction`, else its activities record `source: 'none'` and the row's writer: grep the app's modules for writes of the tables in `tables.ts`.
4. A call of the app's own to `setServiceActor` passes the proof (`{ type: 'api_key' | 'access_token', id }`); the typecheck names it.
5. Code that reads `ActivityModel` handles a security event, whose `action` and `tableName` are null and whose `type` is a `SecurityEventType`, and `source: 'legacy'` on old rows.
6. An app records its own security events: it augments `SecurityEventTypes` (`declare module '#/modules/activities/security-event-types'`), lists each in `securityEvents` of its `defineBackendModule`, and calls `recordSecurityEvent` after the outcome.
7. A `system_roles` insert or an API key revoke made without a request or job context (a console, a script) records no actor: the activity no longer credits the row's grantee or `revokedBy`.
8. The audited `changes` come from `backend/src/db/audited-columns.ts`, a template file: an app cannot add audited columns yet. A test that mocks `#/tables` gives each channel table an `archived` column, and mocks `#/db/audited-columns` when it leaves out a table the registry names: the CDC worker refuses both at load.

## Verify

```sh
pnpm generate
pnpm --filter backend ts
pnpm --filter cdc-worker test
pnpm check
```

For step 3, read each write of the app's own modules to a channel or resource table and confirm it runs inside `tenantContext` or `writeTransaction`. For step 6, sign in and out on a dev stack and read the `activities` rows: each names its actor and `outcome`.
