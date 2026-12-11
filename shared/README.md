<!-- review status:unreviewed -->
# shared

Shared configuration, types, permissions, translations, and utilities used by all packages.

`config/config.default.ts` holds the full base config. Mode files (`config/config.development.ts`, etc.) provide partial overrides, derived from the default where they only vary it, merged via `mergeDeep` into the exported `appConfig`. To add a mode: add it to `ConfigMode` in `src/config-builder/types.ts`, create the config file in `shared/config/`, and register it in `app-config.ts`. `app-config.ts` refuses an invalid config while it builds `appConfig`, and `config-validation.ts` checks the config against the permission policies.

## Origin and services

The app has one `origin` per mode, and every service serves under a path of it (`servicePaths`): the builder derives `frontendUrl`, `apiUrl`, `yjsUrl`, `mcpUrl` and `oauthUrl`, and `services.<slug>.publicUrl`. No mode file and no app names a service URL. `APP_ORIGIN` in the environment replaces the origin, for a build or a container served elsewhere than the config names. `appConfig.isLocal` tells a stack on this machine (development, tunnel, test) from a deployed one (`isDeployed`: staging, production).

`services` in `config/config.default.ts` says which services the app runs and the port each listens on. The same ports are the Vite proxy targets, the deployed containers' ports and the folded services' ports under `singleVM`. `cella/infra/description.yml` states each port and path again, and the deploy engine refuses one that differs from these.

An app adds a service of the backend's bundle with one entry in `src/config-builder/backend-services.app.ts`, a pinned file the template ships empty. The entry's name is its `SERVICE` value and the name of its `services` entry. Its path joins the service paths: it gets a public URL, a dev proxy and a prefix its server strips. The secrets it reads reach its process. Its code is the `service` of a backend module.

## Dev ports

Each app on a machine has its own number, `devAppIndex`, so apps run side by side and a browser tab switches between them by the last digit of the port:

| Port | App number N | App 0 | App 1 | App 2 |
| --- | --- | --- | --- | --- |
| Frontend | 3000 + N | 3000 | 3001 | 3002 |
| Services | 4000 + 10N, a block of ten | 4000-4009 | 4010-4019 | 4020-4029 |
| Dev database | 5432 + 10N | 5432 | 5442 | 5452 |
| Test database | 5434 + 10N | 5434 | 5444 | 5454 |
| Testbed database | 5470 + 10N | 5470 | 5480 | 5490 |

Storybook and Drizzle Studio follow the frontend port (`src/tool-ports.ts`). The database ports follow the number too (`src/local-database.ts`): `pnpm docker` hands them to Docker Compose, and a local stack's database URLs default to them: `.env` names no port. `DATABASE_PORT`, `DATABASE_TEST_PORT` and `DATABASE_TESTBED_PORT` in the environment point one purpose at another server. The numbers run from 0 to 9 without 4, whose internal listener would sit on a port that `fetch` refuses. The config refuses such a port at boot.

A second checkout of the same app gets a further offset. `src/config-builder/app-config.ts` adds it to every service port and to the `localhost` origin, in development and tunnel mode:

- The main checkout keeps the configured ports.
- A linked git worktree claims one of nine port offsets, 100 ports apart: 3100 and 4100-4109, then 3200 and 4200-4209, and so on. The claim is a file in `dev-port-offsets/` of the shared git directory. It is kept between runs and freed when the worktree is removed. Once all nine are held, a new worktree takes an offset whose stack is stopped, and with all nine stacks running its config refuses to load and names the holders.
- `DEV_PORT_OFFSET` sets the offset by hand, `0` for the configured ports. It is read from the process environment only: `.env` loads after the config is built. The database is shared: the offset never moves it.
- The configured ports are the developer's, in the main checkout too. A second stack beside theirs, an agent's or a test's, runs with `DEV_PORT_OFFSET=50` (the next with `60`) and ends with `DEV_PORT_OFFSET=50 pnpm stop` when done. `pnpm testbed` takes offset 70 on top of the checkout's. One CDC process reads a database's replication slot: on the shared database, the stack that starts second waits for the slot and shows no live updates until the first stops.

`appConfig.devPortOffset` reports the result, and `appConfig.frontendUrl` is where that checkout's app runs. Generated files read the same in every checkout: `backend/openapi.cache.json`, and the SDK and docs generated from it, are written with the configured URLs.

`pnpm stop` ends the stack on this checkout's dev ports, watchers included, and a stack an earlier session left behind. The database container stays. `pnpm docker:down` stops it, except in a checkout with an offset, which shares the main checkout's container.

Every dev server and database container listens on `127.0.0.1` only, so no other machine on the network reaches the stack; production and staging listen on every interface. `DEV_HOST=0.0.0.0 pnpm dev` opens the Vite dev server to other devices, such as a phone, while the services it proxies stay on loopback.

## File structure

```
shared
├── index.ts                       Package entry point
├── types.ts                       Core shared types (ConfigMode, EntityType, etc.)
├── config/
│   ├── config.default.ts          Full base app config
│   ├── config.development.ts      Dev overrides
│   ├── config.production.ts       Production overrides
│   ├── config.staging.ts          Staging overrides
│   ├── config.test.ts             Test overrides
│   ├── config.tunnel.ts           Tunnel overrides
│   ├── hierarchy-config.ts        Entity hierarchy definition (builder pattern)
│   ├── permissions-config.ts      Permission policies per entity type
│   └── transloadit-config.ts      Transloadit upload templates
├── json/                          Data files the services read: countries, the app's text blocks
├── locales/                       Translations per language and the namespace manifest (locales/README.md)
├── scripts/                       The repo checks and the style rules (scripts/README.md)
└── src/
    ├── bundle/                    The export bundle's format: manifest, tables, CSV, README
    ├── config-builder/            Merges base + mode config → appConfig, service paths, entity hierarchy, load-time config checks
    ├── documents/                 Stored documents: BlockNote schemas, text and derived data, media references, Yjs seed and token
    ├── permissions/               Access policies and the permission engine, shared by backend & frontend
    ├── schema-evolution/          Lenses and the engine that applies them
    ├── service/                   What a Node service boots with: health app, listen host, service lifecycle (Node only)
    ├── sync/                      Sync engine pieces both ends read: stream frames, seen windows, clocks, replication names
    ├── telemetry/                 OpenTelemetry, tracing, Pino logger, metrics, URL redaction
    ├── testing/                   Test fixtures and the test database
    ├── utils/                     Helpers that name no app concept: display order, entity IDs, nanoid, etc.
    └── *.ts                       One contract per file that two packages read, dev ports and databases, the schema evolution barrel
```

`src/` holds what two packages or more read; a lone file one package reads lives in that package. `utils/` holds helpers that name no app concept. A subject with several files gets a folder, which stays whole where one package reads some of them, and a contract of one file sits in the root.
