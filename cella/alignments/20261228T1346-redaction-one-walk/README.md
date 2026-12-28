---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: redactPaths, backendRedactPaths, paramsInErrors, redactFailedQuery
---
<!-- review:unreviewed -->

# One redaction walk for every telemetry exit

The upgrade applies this alignment's rename table before it merges: `redactUrl` is `redactText`, in `shared/telemetry/redact`. Left to the app: a logger built with `redactPaths` takes `secretKeys`, an app file with its own `redactText` imports the template's under another name, and an app route parameter whose name ends like a secret is listed in `shared/src/telemetry/redact.ts`.

## What & why

Every string that leaves a service passes one function: `redactValues` walks a span, a log line, a log record and a browser report, and replaces the value under a secret key at any depth. A string under any other log key was exported as written, as was a secret key two levels deep. `createLogger` takes `secretKeys`, a set, where it took `redactPaths`. A failed query's bound values stay out at the source: `paramsInErrors` is off in `createPgConnection`.

## Blast radius

An app that builds its own logger, calls `redactUrl`, or has a route parameter named like a secret. A span that records a failed query's error as thrown shows its SQL with placeholders. No schema, API or cache change.

## Run

No script: the upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. To apply the table outside an upgrade:

```sh
pnpm cella align rename 20261228T1346-redaction-one-walk           # report only
pnpm cella align rename 20261228T1346-redaction-one-walk --write   # apply to the tracked files
```

## Manual steps

1. A logger of the app: `createLogger({ redactPaths })` is `createLogger({ secretKeys })`, and `createServiceLog` takes that set as its third argument. Pass `secretLogKeys` from `#/lib/redact-keys`, which replaces its `redactPaths` and `backendRedactPaths` from `#/lib/pino`.
2. An app file that declares its own `redactText` and imports the template's: import the template's as `redactText as redactTemplateText`.
3. Run `backend/tests/security/trace-redaction.test.ts`. It fails on an app route whose path or query parameter ends like a secret (`shareCode`, `inviteToken`) and keeps its value: list the route in `secretPathTemplates` or the key in `sensitiveQueryKeys` in `shared/src/telemetry/redact.ts` with a `// fork:` marker. A parameter that holds no secret goes in `plainParams`.
4. An app database client built with `paramsInErrors: true`: remove the option. No exit takes a bound value out of a failed query's message.
5. A test that reads `Failed query: [REDACTED]` from a span or a log line: the line states the database's reason, and a span that records the error as thrown states the SQL.

## Verify

```sh
pnpm check
pnpm vitest run backend/tests/security/trace-redaction.test.ts backend/tests/security/failed-query-redaction.test.ts
```
