---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: app-env, app-health, app-workers, app-schemas, app-secret-columns, app-retention-steps, app-gate-exceptions, app-product-mocks, extra-local-user-stores
roots: backend, frontend, shared, cdc, yjs, cella/tests
---

# A file the app fills has `.app.` in its name, and the name pins it

The 25 files an app fills moved to `<what>.app.<ext>` names: `backend/src/app-env.ts` is `env.app.ts`,
`backend/src/modules.ts` is `modules.app.ts`, `frontend/src/styling/gradients.css` is `gradients.app.css`, and the
codemod's `RENAMES` lists the rest. The CLI pins such a file by its name, so the template's `pinned` list is empty. The
upgrade carries the app's copy of each file to its new name. The codemod then re-points the app's own imports and drops
the `pinned` and `ignored` entries of `cella/cella.config.ts` that a name now covers.

## What & why

App-filled files had five naming schemes and 27 `pinned` entries, which each app copied by hand at the upgrade's config
gate. Now the name says it: `secret-columns.app.ts` beside `secret-columns.ts`. Exported names stay (`appEnvShape`,
`extraLocalUserStores`). Generated output (`sdk/gen`, `routeTree.gen.ts`) is ignored without an entry, and `ignored`
names `frontend/public/static/common/icons` and `logo` where it named the whole folder, so shared static files arrive.

## Blast radius

Every app. Template imports arrive rewritten; an app file that imports one of the 25 fails typecheck until the codemod
re-points it. It needs the CLI version the template's `package.json` names. No lens, database or `clientCacheVersion`
change.

## Run

```sh
pnpm cella align run 20261130T1020-app-file-names                                                      # report only
pnpm cella align run 20261130T1020-app-file-names -- rewrite backend frontend shared cdc yjs cella/tests   # apply
```

## Manual steps

1. The upgrade stops at the config gate, listing the entries the template dropped: rerun it with `--keep-config`. The merge carries the app's copy of each file to its new name, a stub the app never edited takes the template's, and a file the app deleted stays deleted.
2. Run the codemod with `rewrite`; add a root for each workspace package of the app's own.
3. Read `cella/cella.config.ts`: delete a comment left above an entry it no longer describes, and give each entry left in `pinned` a line saying why the app overrides that template file.
4. A template file the app edited beside an import of a renamed file (`tailwind.css`, `app-layout.tsx`) conflicts: keep the app's edit and the new path.
5. Give the app's own files in template folders an `.app.` name (`<source>.app.test.ts`, `<what>.app.ts`) and drop their `ignored` entries; a route file keeps its name and its entry.
6. Replace `frontend/public/static/common` in `ignored` with its `icons` and `logo` folders, plus `accessibility-conformance-report.pdf` when the app publishes its own report. Never drop the entry alone: the next upgrade would overwrite the app's icons and logo.
7. `backend/scripts/seeds/showcase.json` is `showcase.app.json`: an app script that reads it by path follows.

## Verify

```sh
pnpm cella align run 20261130T1020-app-file-names   # 0 files to move, 0 paths to rewrite, 0 config entries to drop
pnpm cella analyze                                  # no warning about a pin or an ignored entry
pnpm check
```
