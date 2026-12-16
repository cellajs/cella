---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: packageJsonKeys, fileLinkMode, storeOutputs, rampTo
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 122da242) -->

# The deploy description declares one database, not stores

In `cella/infra/description.app.yml` a `stores:` block becomes `database:`, with what stood under `primary:` one level up
and no `kind`. `cella/cella.config.ts` drops `packageJsonKeys` and `fileLinkMode`. Each environment needs one apply
before its next deploy. All three come with `@cellajs/cli` 0.17.0.

## What & why

The engine runs one managed database, so its description no longer takes a list of stores of a kind. The stack output
`storeOutputs` is now `database`. The CLI merges a fixed set of `package.json` keys, so the two config keys do
nothing. The CLI also writes a file's review line in a new form, `review:reviewed by:<handle> (<date>, <fingerprint>)`.

## Blast radius

Every app owes the apply. The description changes only in an app whose `description.app.yml` has a `stores:` block, for
logins of its own. The database, its data and its logins stay. No `clientCacheVersion` change.

## Run

No script: manual. `pnpm check` rewrites the app's review markers during the upgrade and keeps each review. Convert none
ahead of it: the merge then conflicts in more files.

## Manual steps

1. In `cella/infra/description.app.yml`, replace `stores:` and `primary:` with `database:`, move `secretConsumers` and `logins` up one level, and delete a `kind` line. Until then every `pnpm cella infra` action that reads the description refuses with `stores: Unrecognized key`.
2. In `cella/cella.config.ts`, delete `packageJsonKeys` and `fileLinkMode`.
3. Where a conflict holds only the review marker, keep the app's side: `pnpm check` gives it the new form.
4. In `cella/infra/.env.<mode>`, delete `SCW_ACCESS_KEY` and `SCW_SECRET_KEY`: the CLI no longer reads them there, and warns.
5. Delete `rampTo` from the app's own bench phases and bench docs.
6. Merge the upgrade, then run `pnpm cella infra apply --mode <mode>` from that commit for each environment, before the release PR merges where the environment follows releases. Until then `rotate-secrets` refuses as well.
7. An environment last applied before template 0.48.0 may still keep a Pulumi passphrase, which this CLI no longer moves: apply it with the current CLI before the upgrade.

## Verify

```sh
pnpm cella infra description --mode production   # prints the app, no refusal
pnpm --filter ./cella test
pnpm check
```

The plan of the apply names no database resource. Stop if it does.
