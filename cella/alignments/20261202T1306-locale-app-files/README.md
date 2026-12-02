---
breaking: true
clientCacheBump: false
caughtBy: compiler
roots: backend, frontend, shared, cdc, yjs, cella/tests
---

# An app's locale files are `common.app.json` and `error.app.json`

`shared/locales/<language>/app.json` is `common.app.json` and `appError.json` is `error.app.json`, and the name pins
both. `appError.json` no longer has a namespace of its own: like `common.app.json` into `c`, it merges into `error`, its
keys winning. The codemod moves both files in every language folder, re-points imports, renames the `app` and
`appError` keys of `toRuntimeNamespaces({...})`, turns `appError:` keys and namespace lists into `error`, and drops the
four `ignored` entries of `cella/cella.config.ts`.

## What & why

The two files an app fills follow the `.app.` naming of alignment `20261130T1020-app-file-names`, and a file name
is no longer a namespace an identifier has to spell. `shared/locales/namespaces.json` merges `error.app` into `error`,
so `errorNamespaces`, the `appError` entries of the i18n `ns` lists and `'appError'` in `i18next-resources.d.ts` are gone.

## Blast radius

Every app with texts in either file. Imports of the old paths and an `appError` namespace in typed code fail typecheck.
A `toRuntimeNamespaces` key left at `app` or `appError` fails nothing and drops the app's texts. No lens, database or
`clientCacheVersion` change.

## Run

```sh
pnpm cella align run 20261202T1306-locale-app-files                                                      # report only
pnpm cella align run 20261202T1306-locale-app-files -- rewrite backend frontend shared cdc yjs cella/tests   # apply
```

## Manual steps

1. The upgrade stops at the config gate, listing the four locale entries the template dropped: rerun it with `--keep-config`.
2. Run the codemod with `rewrite`. Where it reports `check by hand`, compare the two files: when they hold each other's texts, swap them.
3. Fix each line the codemod reports `by hand`: a test's resource bundle under `appError` becomes a write to `error` that the test restores after.
4. Delete a comment in `cella/cella.config.ts` left above no entry.

## Verify

```sh
pnpm cella align run 20261202T1306-locale-app-files   # no by hand line; 0 files to move, 0 paths and keys to rewrite, 0 config entries to drop
pnpm check
```
