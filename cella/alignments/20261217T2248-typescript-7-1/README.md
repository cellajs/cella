---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: tsgo, @typescript/native-preview, from 'typescript'
---
<!-- review:unreviewed -->

# TypeScript 7.1 replaces the native preview, and backend, cdc and yjs check against es2026

Every workspace package type-checks with `tsc` from `typescript` 7.1, which replaces `tsgo` from `@typescript/native-preview`. An app-owned workspace package that still runs `tsgo` switches the same way, and app code that 7.1 checks more strictly is fixed where `pnpm ts` points.

## What & why

`typescript` 7.1 is the stable release of the native compiler the preview shipped, faster and with less memory. Its package has no JS compiler API, which hey-api's codegen called up to 0.99. The sdk package takes a build of hey-api's main branch that prints its code without TypeScript. Pulumi parses each function it serializes with that API, in a JavaScript program too. So the cella package names `@typescript/typescript6` as its `typescript`, and gets `tsc` from the root. backend, cdc and yjs take `lib: es2026`. Node 26 runs all of its methods except `Math.sumPrecise`.

## Blast radius

Type checking and dependencies only. No database, wire or `clientCacheVersion` change. 7.1 checks distributive type parameters more strictly and ships regenerated DOM types, so app code can fail `pnpm ts`. An app whose own packages and scripts never name `tsgo` or import `typescript` only runs the checks.

## Run

No script: manual.

## Manual steps

1. In an app-owned workspace package, replace `@typescript/native-preview` with `"typescript": "7.1.2"` and `tsgo` with `tsc` in its scripts.
2. A package whose code or dependency imports the `typescript` JS API names `"typescript": "npm:@typescript/typescript6@6.0.2"`, as `cella/package.json` does for Pulumi: pnpm takes a peer from the package that depends on it.
3. An app that pins `pnpm-workspace.yaml` drops `typescript` from `updateConfig.ignoreDependencies` and adds `@hey-api/openapi-ts` and `@hey-api/spec-types` there.
4. Fix what `pnpm ts` reports.

## Verify

```sh
pnpm install
pnpm sdk
pnpm check
```
