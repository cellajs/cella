---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: usage_days, storageLocation, dataSubjects, processingActivities, vatNumber
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c25823fa) -->

# The privacy page describes monitoring only through a listed monitoring service

An app that reports to monitoring lists that service in `appSubprocessors` of `legal-config.app.ts` with
`monitoring: true` and its retention. Entries drop `processingActivities`, `purposes`, `dpa`, `optional`,
`dataSubjects` and `storageLocation`, which the compiler flags.

## What & why

The privacy page shows the Monitoring row, its paragraph and its cookie sentence only while a `Subprocessor` with
`monitoring: true` is listed, and it names that service. The `usage_days` row merges into Monitoring. A row whose
`legalName` equals `appConfig.company.name` reads "(our own service)". The page must name where monitoring data goes
and for how long, and the dropped fields were never rendered.

## Blast radius

Every app. An app with entries of its own fixes them where typecheck fails. An app that reports to monitoring and
lists no service loses the Monitoring row until it adds one. No database, cache or lens change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `frontend/src/modules/legal/legal-config.app.ts`: drop the six fields from each entry of `appSubprocessors` and `appDataTypes`.
2. Not caught by the compiler. An app that sets `monitoring.dsn` or `OTEL_EXPORTER_OTLP_ENDPOINT` anywhere adds its monitoring service to `appSubprocessors` with `monitoring: true` and `retention: { what: 'Monitoring reports', days: <its raw period> }`. Example: Tracy, run by the app's own company, `legalName` equal to `appConfig.company.name`, 90 days.
3. Not caught by the compiler. `shared/config/config.default.ts`: `company.vatNumber` holds the app's own number or is left out; `NL001234567B01` is the format's example.

## Verify

```sh
git grep -n -e 'NL001234567B01' -e "slug: 'usage_days'" -- shared frontend/src
pnpm check
```

The grep prints nothing. By hand: `/legal/privacy` lists the monitoring service with its period under
Subprocessors and in "How long we keep data", and shows the Monitoring row only in an app that reports.
