---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: .migration.ts, SideEffectProducer, scripts/migrations, quotedTable
generate: true
---
<!-- review:unreviewed -->

# A side-effect producer is one function in a file named for its block

An app's own producer moves from `backend/scripts/migrations/<n>-<x>.migration.ts` to `backend/scripts/side-effects/<n>-<x>.side-effect.ts` and exports one function, `sideEffect`, which returns its block. The block has no `tag` and the export no `name`: the file name is both. Then run `pnpm generate` once.

## What & why

A producer file was called a migration and had four names: the file, `name`, `tag` and `title`. The file name is now the block's tag, and `generateSideEffects` finds the files itself. `SideEffectBlock` comes from `scripts/side-effects/combine-side-effects.ts`, and `SideEffectProducer` is gone from `scripts/types.ts`. `baseline.ts` is in `scripts/db/`. `quotedTable` of `runtime-privileges.ts` is `ident` of `#/db/sql-objects`.

## Blast radius

An app with a producer of its own has steps 1 to 3. Every app runs `pnpm generate`: the side-effects file changes its headings only, and each database runs it again at the next release. No table and no cache change.

## Run

No script: manual.

## Manual steps

1. For each producer of the app: `git mv backend/scripts/migrations/<n>-<x>.migration.ts backend/scripts/side-effects/<n>-<x>.side-effect.ts`. The part between the number and `.side-effect.ts` heads the block.
2. In each, the `run` function becomes `export function sideEffect(): SideEffectBlock` (`async` with `Promise<SideEffectBlock>` only when it awaits). Delete the `export const sideEffect = { name, produce }` object and the `tag` line, and import the type from `./combine-side-effects`.
3. A producer that changes rows once is no side effect: it runs again whenever any block changes. Move its statement to a hand-written folder (`pnpm generate -- --custom --name <name>`) and delete the file. In the upgrade that brings `20261223T1121-one-id`, the statement goes at the top of that upgrade's generated migration, for the reason step 1 of `20261223T1032-video-link-players` gives.
4. Run `pnpm generate` and commit `backend/drizzle/side-effects.sql`.

## Verify

```sh
ls backend/scripts/migrations                                 # no such folder
pnpm generate && git status --porcelain -- backend/drizzle   # no line
pnpm check
```
