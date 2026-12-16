---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: coHosted
---
<!-- review:unreviewed -->

# The deploy description states no coHosted flag

`@cellajs/cli` 0.18.0 derives which services run inside the API under `singleVM`. Remove every `coHosted` line from
`cella/infra/description.app.yml`, in the same commit that takes the new CLI. A service the API does not start, such as
one with an image of its own, states `placement: vm`.

## What & why

Under `singleVM` every service folds into the API's process, except the `primaryRollout` service, which is the host,
and a service that states a `placement`. The engine refuses `coHosted` as an unknown key. The API itself starts every
enabled service it knows under `singleVM`, without reading the flag. One that lacked the flag ran twice: inside the API
and on a machine of its own.

## Blast radius

Breaking for an app with a service of its own in `description.app.yml`. Any other app takes the template's
`description.yml` and changes nothing. No apply is owed: the applied description keeps its hash. The exception is a
service that had no `coHosted: true` (step 4). No database or cache change.

## Run

No script: manual.

## Manual steps

1. Caught by the tests. `cella/infra/description.app.yml`: delete the `coHosted` line of each service.
2. Caught by the tests. An app that pins `cella/infra/description.yml` deletes the five lines there too: `cdc`, `yjs`, `mcp`, `oauth` and `jobs`.
3. No test finds this one. A service that had no `coHosted: true` because the API does not start it, as one with an image of its own, now states `placement: vm`. Without that line it gets no machine under `singleVM` and runs nowhere.
4. A service that had no `coHosted: true` and no `placement` changes the applied description, whether it now folds or gains `placement: vm`. Run `pnpm cella infra apply --mode <mode>` from the merged commit for each environment. For one that now folds under `singleVM`, the next deploy retires its machine.

## Verify

```sh
pnpm --filter ./cella test
pnpm cella infra description --mode production
pnpm check
```
