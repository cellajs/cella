---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: surfaces, worker, cdc-worker, yjs-worker, x-tool, tenantContext, serviceGuard, resolvePlacement, paginationSchema, mockPaginated, appWorkers, invalid_credentials, ambiguous_placement, sync_document_replaced, no_permission_for_sync, worker_away, backendUrl, operatorMails, pending_not_mailed, step_up_no_mail
roots: backend, frontend, shared
---

# Services, files and functions take the docs' words

The template's services, files and exported functions take the words their docs pages define, and the codemod renames every use in app code: `tenantContext` is `tenantWrite`, `serviceGuard` is `machineGuard`, `resolvePlacement` is `resolveRowHome`, `paginationSchema` is `listPageSchema`, `appWorkers` is `appBackendServices`, `appConfig.backendUrl` is `apiUrl`, `operatorMails` is `operatorEmails`, a module manifest's `scope` is `packages` and its `owner` is `maintainer`. Three keys and two pinned file names are manual steps: `appConfig.surfaces`, a backend module's `worker`, and `workers.app.ts` and `attachment-placement.app.ts`.

## What & why

Identifiers said `worker`, `placement`, `reject` and `scope` where the docs say service, home, refuse and access scope, and AGENTS.md reserves `worker` for a browser worker. A sent message is an email, never a mail, and a module manifest names its `maintainer`: `owner` is the permission engine's word. The names now follow the docs: CDC and the Yjs relay are services (packages `cdc` and `yjs-relay`), a product row has a home, a batch refuses ids. Four error types follow: `invalid_proof`, `ambiguous_home`, `document_reseeded`, `no_permission_to_edit`.

## Blast radius

Every app: about 370 exported names, 50 moved files, the config key `operatorMails`, the pinned `modules.app.ts`, `health.app.ts`, `lti-context-channel.app.ts` and two renamed pinned files. Breaking on the wire: renamed fields, two auth paths, SDK operation names. `clientCacheVersion` goes up; no lens, no database change.

## Run

```sh
pnpm cella align run 20261209T0735-docs-vocabulary                                        # report only
pnpm cella align run 20261209T0735-docs-vocabulary -- rewrite backend frontend shared    # apply
```

## Manual steps

1. `git mv shared/src/config-builder/workers.app.ts shared/src/config-builder/backend-services.app.ts`; the codemod already re-points its imports and names.
2. `git mv backend/src/modules/attachment/attachment-placement.app.ts backend/src/modules/attachment/attachment-seed-homes.app.ts`, the same way.
3. In the app's config files, `surfaces` becomes `arrangements`.
4. A backend module that declares a `worker` declares it as `service`.
5. A script, Dockerfile line or CI step of the app's own that names `cdc-worker` or `yjs-worker` takes `cdc` or `yjs-relay`; `--filter ./yjs` works for both.
6. Code or a locale override (`error.app.json`) that names `invalid_credentials`, `ambiguous_placement`, `sync_document_replaced` or `no_permission_for_sync` takes the new type.
7. A route written with the raw extension key `'x-tool'` takes `'x-mcp-tool'`.
8. A locale override (`common.app.json`) of `pending_not_mailed` or `step_up_no_mail` takes `pending_not_emailed` or `step_up_no_email`.
9. An app that sets its own `clientCacheVersion` bumps it.

## Verify

```sh
pnpm check
pnpm test
```
