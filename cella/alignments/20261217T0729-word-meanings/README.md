---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: TEST_MODE, processIdentityEnv, infra identities, sso-connect, connected-apps, /public/tenants, publicSharing, requestDays, updateOps, resolveUpdateOps, loadContextNames, resolveContextId, contextId, boundVersion, bound_version, appRuntimeGrants, generation, signalVersions
generate: true
roots: frontend/src, backend, cdc, yjs, shared
---
<!-- review:unreviewed -->

# Words with one meaning each: lane, counter, draft, provenance, thread, submission

About 180 exports took a name with one meaning, and the codemod renames them where an app imports them. The stored names follow with a migration: the table `requests` is `submissions`, `notifications.context_id` is `thread_id`, `yjs_documents.generation` is `seed_id`, `activities.context` is `source_details` and `lti_contexts.import_read_count` is `import_found_count`. `/connected-apps` is `/authorized-apps`, `/sso/connect` is `/sso/add-identity`, and the token kind `sso-connect` is `sso-add-identity`. Options, config keys, paths and module methods are manual steps: `updateOps` is `fieldOps`, `publicSharing` is `shareLinks`, `/public/tenants/` is `/share/tenants/`, `loadContextNames` is `loadThreadNames`. With CLI 0.19.0, `pnpm cella infra identities` is `pnpm cella infra iam`.

## What & why

"View", "version", "live", "held", "context", "record", "request" and a dozen other words each named several things. Each now names one, and AGENTS.md lists them: a `lane` is what a client syncs, a `counter` a number the system bumps, a `draft` an unpublished row, `provenance` what a write transaction carries, a `thread` what groups a notification, a `submission` a stored contact row.

## Blast radius

Every app: its modules import renamed exports, its product schemas pass `updateOps`, and it migrates. The catch-up body, the stream signal frame, the Yjs pull and push, an inbox row and auth routes change shape: `clientCacheVersion` rises. Unsaved form values are dropped once.

## Run

```sh
pnpm cella align run 20261217T0729-word-meanings
pnpm cella align run 20261217T0729-word-meanings -- rewrite frontend/src backend cdc yjs shared
```

## Manual steps

1. A product schema passes `fieldOps` to `evolutionContract.product()`, and an operation calls the contract's `resolveFieldOps` and `resolveServerFieldOps`.
2. A notification source declares `resolveThreadId` and `loadThreadNames`; an inbox row, the mark-read body and a notification link carry `threadId`.
3. In the app's config, `tenantKinds.<kind>.publicSharing` is `shareLinks`, `retention.requestDays` is `submissionDays`, `pageSizes.requests` is `pageSizes.submissions`, and `tokenKinds` lists `sso-add-identity` for `sso-connect`.
4. A module that serves rows behind a share link mounts them at `/share/tenants/:tenantId/<plural>`, not `/public/tenants/`.
5. `product-tables.app.ts` exports `appRuntimePrivileges`, and `attachment-seed-homes.app.ts` returns `home` where it returned `placement`.
6. A list query's options and `getOrderColumns` take `{ field, direction }` for `{ sort, order }`, and a parsed `orderBy` holds `field` and `direction`.
7. An app with a product binding renames its host table's `boundVersion` to `boundCounter`, and adds a column rename hint from `bound_version` to `bound_counter` for that table to `hints.json`.
8. Run `pnpm generate --hints "$(cat cella/alignments/20261217T0729-word-meanings/hints.json)"`, then put the statements of `data.sql` in the migration where their comments say.
9. Test helpers: a session's `sessionToken` is `sessionSecret`, `createInvitation(...).inactiveMembership` is `.invitation`, and `textDocument` is `textDescription`.
10. Where the codemod reports `by hand`, the file names the module without importing the name: a `vi.mock` factory, or a local of the same name to leave alone.
11. Not caught by the compiler: `TEST_MODE` in the app's package scripts, CI workflows and Vitest configs is `TEST_SUITE`.
12. Not caught by the compiler: an app's own SQL, scripts or runbooks that name `requests`, `context_id`, `generation`, `bound_version`, the activities column `context` or the token kind `sso-connect`.
13. The CLI rises to 0.19.0: `pnpm cella infra identities` is `pnpm cella infra iam`, the status checks `identity.project` and `identity.keyAges` are `iam.project` and `iam.keyAges`, and the description key `processIdentityEnv` is `perProcessEnv`. The template's docs and `description.yml` arrive renamed; an app's own `description.app.yml`, scripts and runbooks take the new names by hand.

## Verify

```sh
pnpm generate   # a second run reports the migration unchanged
pnpm check
pnpm test:registry
```
