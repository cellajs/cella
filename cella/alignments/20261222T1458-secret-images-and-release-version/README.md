---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: COOKIE_SECRET, DATA_ENCRYPTION_KEY, OTEL_EXPORTER_OTLP_HEADERS
---
<!-- review:unreviewed -->

# A runtime secret lists its images, and a release states its version

`@cellajs/cli` 0.22.0 changes the applied description of every app: run `pnpm cella infra apply` once per environment
from the commit that takes it. In `cella/infra/description.app.yml`, a service that runs the backend image no longer adds
itself to `COOKIE_SECRET`, `DATA_ENCRYPTION_KEY` or `OTEL_EXPORTER_OTLP_HEADERS`. A release tag deploys only a commit
whose root `package.json` states the tag's version.

## What & why

A runtime secret takes `images:` beside `services:` and reaches every service that runs one of those images,
`reusesImageOf` included. The template's three entries use it, so a new service of the backend image cannot miss a
secret its env schema requires. The applied description drops the fields that stood in for a former name. Where an
environment deploys releases only, the right to make a tag selects no commit: the default branch alone decides.

## Blast radius

Every deployed app owes one apply per environment. An app with a backend-image service of its own can delete lines. An
app whose releases do not write `version` in the root `package.json` stops deploying. No database or cache change.

## Run

No script: manual.

## Manual steps

1. No test finds this one. `cella/infra/description.app.yml`: where a service with `reusesImageOf: backend` adds itself to `COOKIE_SECRET`, `DATA_ENCRYPTION_KEY` or `OTEL_EXPORTER_OTLP_HEADERS`, delete that entry. Left in place it changes nothing.
2. An app that pins `cella/infra/description.yml` gives `COOKIE_SECRET` and `DATA_ENCRYPTION_KEY` `images: [backend]` and `OTEL_EXPORTER_OTLP_HEADERS` `images: [backend, cdc, yjs]`, each in place of its `services` line.
3. Caught by the release PR's `release-applied` check. Run `pnpm cella infra apply --mode <mode>` for each environment from the commit that takes the CLI. Until then a deploy ends `apply needed` and the release before it keeps serving.
4. No test finds this one. An app that tags its releases with another tool than release-please writes the tag's version to the root `package.json` in the tagged commit. The rule holds from the apply of step 3 on: a run rejects any other tag with "deploys a release as the version its commit states".

## Verify

```sh
pnpm --filter ./cella test
pnpm cella infra description --mode production
git show <newest release tag>:package.json | grep '"version"'
pnpm check
```

The description lists the three secrets under each service that runs the backend image. The `git show` line prints the
tag's own version.
