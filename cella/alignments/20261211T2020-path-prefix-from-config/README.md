---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: pathPrefix
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, a626da70) -->

# The deploy description states no path prefix

`@cellajs/cli` 0.16.0 reads the path of each `lbRoute: path` service from its URL in `appConfig`. Remove every
`pathPrefix` line from `cella/infra/description.app.yml`, in the same commit that takes the new CLI.

## What & why

A routed service stated its path twice: in `appConfig`, and as `pathPrefix` in the description, where the engine only
compared the two. The engine now takes the path from `appConfig.services.<slug>.publicUrl` and refuses `pathPrefix` as
an unknown key. It also refuses a routed service whose URL is missing, has more than one path segment or shares its
path with another service.

## Blast radius

Breaking for an app with a routed service of its own in `description.app.yml`. Any other app takes the template's
`description.yml` and changes nothing. No apply is owed: the applied description keeps its hash. No database or cache
change.

## Run

No script: manual.

## Manual steps

1. Caught by the tests. `cella/infra/description.app.yml`: delete the `pathPrefix` line of each service and keep `lbRoute: path`.
2. Caught by the tests. An app that pins `cella/infra/description.yml` deletes the four lines there too: `/api`, `/yjs`, `/mcp` and `/oauth`.

## Verify

```sh
pnpm --filter ./cella test
pnpm cella infra description --mode production
pnpm check
```
