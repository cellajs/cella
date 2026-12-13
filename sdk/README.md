<!-- review:flipvanhaaren status:reviewed (2026-12-12, 01aa7b75) -->
# sdk

Auto-generated TypeScript SDK for the backend API.

[@hey-api/openapi-ts](https://heyapi.dev) generates a typed SDK from `backend/openapi.cache.json`: API functions, Zod v4 runtime schemas, and a fetch-based client (`@hey-api/client-fetch`) that throws on error.

## File structure

```
sdk
├── openapi-ts.config.ts          Hey API generation config
├── gen/                           Generated output (do not edit)
│   ├── index.ts                   Re-exports all SDK functions
│   ├── sdk.gen.ts                 Type-safe API functions
│   ├── types.gen.ts               All generated TypeScript types
│   ├── zod.gen.ts                 Zod validation schemas
│   ├── client.gen.ts              Client configuration
│   ├── openapi.json               The backend's spec, copied as written
│   ├── client/                    HTTP client utilities
│   └── core/                      Internal helpers
└── src/
    ├── generate-sdk.ts            Generates `gen/` from the spec; `--watch` regenerates on change
    ├── docs-types.ts              Types for the docs JSON, imported by the frontend as `sdk/docs-types`
    ├── .spec-hash                 Cached spec hash (skip redundant runs)
    ├── openapi-parser/            Derives the docs JSON from the spec, for Vite to serve
    └── plugins/
        └── tsdoc/                 Adds TSDoc comments to generated functions
```

## Generation lifecycle

1. The backend writes `backend/openapi.cache.json`: `pnpm sdk` runs this step and the next in one process, and under `pnpm dev` the API writes it at each start
2. `generate-sdk.ts` runs `@hey-api/openapi-ts` with `openapi-ts.config.ts` into a temp folder
3. Only files that differ from `sdk/gen/` are copied, which avoids needless HMR triggers
4. Vite serves `openapi.json`, `types.gen.ts` and `zod.gen.ts` from `sdk/gen` under `/static`, plus `docs.gen/`, which [sdk-static.ts](../frontend/vite/sdk-static.ts) derives from the spec; a deploy first writes its environment's spec over `openapi.json`

## Exports

| Import path  | Description                                   |
| ------------ | --------------------------------------------- |
| `sdk`        | All generated SDK functions                   |
| `sdk/client` | HTTP client, `createClient`, config utilities |
| `sdk/docs-types` | Types for the docs JSON served at `/static/docs.gen/` |
| `sdk/*`      | Wildcard, e.g. `sdk/types.gen`, `sdk/zod.gen` |


## Scripts

```sh
pnpm sdk                 # From the repo root: write the spec and generate the SDK
pnpm --filter sdk dev    # Watch openapi.cache.json and regenerate on change
```

## Development

The frontend dev server watches SDK output via `frontend/vite/sdk-watch.ts`.
