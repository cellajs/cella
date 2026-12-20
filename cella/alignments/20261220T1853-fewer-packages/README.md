---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: svgrOptions, transportOptions, SENTRY_AUTH_TOKEN
---
<!-- review:unreviewed -->

# Six packages leave the template, and `*.svg?react` loads through `svgComponent`

The template no longer installs `vite-plugin-svgr`, `@sentry/vite-plugin`, `@hookform/resolvers`, `pino-pretty`, `maxmind` and `chokidar`: an app's own code that imports one moves to the replacement or lists the package itself, and a `// fork:` call of `svgr()` with `svgrOptions.replaceAttrValues` becomes `svgComponent({ replaceAttrValues })`.

## What & why

Each package served one call that own lines or a smaller package now make: `svgComponent` and `debugIds` in `frontend/vite/`, `formResolver`, `prettyLogStream`, `mmdb-lib` and `fs.watch`. The six brought 52 packages from 30 maintainer accounts. `createLogger` takes `pretty: { message }` where it took `transportOptions`. The frontend build still writes debug ids, and no longer uploads source maps when `SENTRY_AUTH_TOKEN` and `SENTRY_URL` are set.

## Blast radius

An app whose own code imports one of the six, passes `transportOptions`, or forks the `svgr()` call, as projectcampus does. An app that holds only the template's copies is done after the upgrade. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. projectcampus, `frontend/vite.config.ts`: the `// fork:` region calls `svgComponent({ replaceAttrValues: { ... } })` with the map it passed as `svgrOptions.replaceAttrValues`.
2. A component imported with `?react` takes no `children` prop: React refuses children beside the markup the component sets.
3. Own code that calls `zodResolver` calls `formResolver` from `~/utils/form-resolver`, and an own `createLogger` call passes `pretty: { message: (record) => string }` for `transportOptions`.
4. Own code that imports `maxmind`, `chokidar` or `pino-pretty`, or needs another svgr feature (an svgr config file, the `ReactComponent` export), lists the package in that workspace package's `package.json`.
5. A build that set `SENTRY_AUTH_TOKEN` and `SENTRY_URL` uploads the maps in `frontend/dist` in a step of its own after the build.

## Verify

```sh
pnpm check
pnpm --filter frontend build
```
