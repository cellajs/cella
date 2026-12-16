---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, da88c2c3) -->

# `JSON.parse` and a fetch body are `unknown`, and the backend checks without browser types

`JSON.parse`, `Response.json()` and a push message's `json()` now return `unknown`, and `backend/tsconfig.json` no longer loads the DOM library. An app's typed `const x: T = JSON.parse(text)` and a browser global in its backend code stop compiling: the type check names each site, and there is no codemod.

## What & why

`JSON.parse` returned `any`, which made `const x: Foo = JSON.parse(text)` a cast nobody wrote. `shared/src/boundary.d.ts` and `boundary.dom.d.ts` retype the three readers, and every package's `tsconfig.json` includes them. One `parseJson` in `shared/utils/parse-json` answers `undefined` for text that is no JSON, for a schema or a guard to refuse. The backend checks with `lib: ["es2024"]`, as CDC and the Yjs relay did.

## Blast radius

App code that assigns parsed JSON or a fetch body to a typed variable, backend code that names `window` or `document`, and a backend test that reads `(await res.json()).field`. No runtime change, no database change, no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Production code: `const x: T = JSON.parse(text)` becomes `schema.safeParse(parseJson(text))`, or `const x: unknown = JSON.parse(text)` and a narrowing with `isRecord` and `typeof`. `parseJson` is imported from `shared/utils/parse-json`: its copy in `#/lib/guarded-fetch` is gone.
2. A fetch body: `const body: T = await response.json()` takes the same two forms.
3. Tests: `JSON.parse(text) as Fixture` for a test's own fixture, and `expect(await res.json()).toMatchObject({ type })` where a test read a field off the body.
4. Backend code that names `window` or `document` moves to the frontend. The generated SDK client's `BodyInit` is declared in `backend/src/sdk-client.d.ts`.
5. A tsconfig the app owns (a package of its own) adds `../shared/src/boundary.d.ts` to `include`, and `../shared/src/boundary.dom.d.ts` where it loads the DOM library.
6. A stored description is read through `parseBlocks` from `shared/documents/text-from-block`. `SeedBlock` is gone: `parseDescription` answers `DescriptionBlock[]`.

## Verify

```sh
pnpm check
```
