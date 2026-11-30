---
breaking: false
clientCacheBump: false
---

# An app's own deployment lines have a file of their own

An app that edited `cella/infra/description.yml` moves its own lines into `cella/infra/description.app.yml`, as whole
entries or as patches of the template's, reverts `description.yml`, lists the new file under `ignored`, and compares the
printed description before and after. An environment whose description moved owes one apply.

## What & why

`@cellajs/cli` 0.13.0 merges `cella/infra/description.app.yml` into `description.yml` before it checks the description.
Maps merge key by key, the template's keys first. Lists join, the template's members first. Any other value of the
app's replaces the template's, and `pnpm cella infra description` lists each replacement on stderr. The template ships
no such file, and an upgrade keeps it. The app's lines then never conflict with a template edit beside them.

## Blast radius

Not breaking: without the file the engine reads `description.yml` alone, and the hash stays the same. No lens, database
or `clientCacheVersion` change. Moving the lines can move the hash once: a secret placed among the template's goes to
the end of `runtimeSecrets`, an ordered list in the hash.

## Run

No script: manual.

## Manual steps

1. Before the move, save what `pnpm cella infra description --mode <mode>` prints for each mode an environment deploys.
2. Create `cella/infra/description.app.yml` with `# yaml-language-server: $schema=../../node_modules/@cellajs/cli/dist/infra-description-app.schema.json` as its first line.
3. Move each service, runtime secret, store or managed key of the app's own into it whole, with its comments.
4. For an entry of the template the app changed, write only what changed: an added list member as a list of the new members (`COOKIE_SECRET: { services: [reports] }`), a changed value as its key with the app's value. A per-mode value states every mode.
5. Revert `cella/infra/description.yml` to the template's text.
6. Add `cella/infra/description.app.yml` to `ignored` in `cella/cella.config.ts`.
7. Print the description again per mode and diff it with step 1's: only the order of `runtimeSecrets` may differ. Its stderr lists each value the app's file replaces: check that each is one the app meant to set.
8. A load that refuses an entry as declared twice found a patch with every required field of the template's entry: drop the fields the app leaves as they are, or keep that edit in `description.yml` with a `# fork:` marker.
9. Where step 7 showed a difference, run `pnpm cella infra apply --mode <mode>` once per environment that follows releases, after the move merges: until then its scheduled runs end **apply needed** on `runtimeSecrets changed`.

## Verify

```sh
pnpm cella infra description --mode production
pnpm --filter cella-tools test
pnpm check
```
