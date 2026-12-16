---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: VITE_MONITORING_DSN
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c92e3359) -->

# A flag turns the browser's local reports on

`VITE_MONITORING=true` in `frontend/.env` replaces `VITE_MONITORING_DSN`. The address moves to `monitoring.dsn` of
`shared/config/config.development.ts`, and a local page reports to it only with the flag.

## What & why

The DSN of a local receiver is the same on every machine and its public key is no secret, so it belongs in config.
What differs per machine is whether the receiver runs there. `VITE_MONITORING` says that, off by default, in every local
mode. A deployed mode reports whenever its config names a DSN, and ignores the flag.

## Blast radius

An app whose developers report to a local receiver, or whose development or tunnel config already names a DSN: the
browser stops reporting on a machine without the flag. Deployed pages, the servers' telemetry, the database and the
client cache do not change.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. `shared/config/config.development.ts`: set `monitoring: { dsn }` to the value developers hold in `VITE_MONITORING_DSN`. Do the same in `config.tunnel.ts` when a tunnel page must report.
2. Not caught by the compiler. Each developer's `frontend/.env`: replace the `VITE_MONITORING_DSN` line with `VITE_MONITORING=true`. A line left behind does nothing.
3. Not caught by the compiler. A test of the app's own that mocks `shared/monitoring-dsn` to turn reporting on adds `vi.stubEnv('VITE_MONITORING', 'true')` before it imports the page's code.

## Verify

```sh
pnpm check
```

With the flag, a reload in development posts an `envelope` request to the DSN's origin. Without it, there is none.
