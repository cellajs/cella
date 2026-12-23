---
breaking: false
clientCacheBump: false
grep: usage.day, ApiKeyRefusal, appExportedChanges, export-changes.app
---
<!-- review:unreviewed -->

# Request spans record their rejection, role and request id, and CDC and the backend send named events

An app with no edits in this area has nothing to do. Its `X-Request-Id` is a UUID v7, `usage.day` is no longer on a
request span, and `ApiKeyRefusal` gained `revoked_api_key` and `expired_api_key` (the client still reads
`invalid_api_key`). The monitoring app, which built these edits in its fork, takes upstream's copy of each file.

## What & why

A request span records `refusal.type`, `refusal.status`, `refusal.reason`, `request.id`, `user.roles` and
`user.system_admin`; only an untyped error is a crash. A log line whose sampled span holds its exception carries
`spanHoldsException`. CDC sends a named event per listed change and security event after a flush commits
(`cdc/src/pipeline/export-changes.ts`), and the backend sends `email.sent`, `job.completed`, `job.failed` and
`sign_up.started` (`send-named-event.ts`). Every app then sends the facts a monitor counts in one shape.

## Blast radius

Nothing breaks. A test or query of the app that reads `usage.day` from a span, or matches `ApiKeyRefusal`
exhaustively, follows. No database, wire body or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. An app that reads `usage.day` from a request span reads `usage.previous_day` or cuts the day from the span's start.
2. An app with a `switch` over `ApiKeyRefusal` adds `revoked_api_key` and `expired_api_key`.
3. tracy: take upstream's copy of every file this alignment's PR changed, in each conflict, and drop its `// fork:` markers there.
4. tracy: delete `cdc/src/pipeline/export-changes.app.ts`; the template's list in `export-changes.ts` is the whole list.
5. tracy: remove the rows of these files from the table "Template changes in this fork" in `.todos/LEDGER.md`.

## Verify

```sh
pnpm exec vitest run --project=backend tests/refusal-spans tests/usage/request-span-roles tests/emails/mail-records
pnpm exec vitest run --project=cdc src/tests/export-changes src/tests/flush-buffer
pnpm check
```
