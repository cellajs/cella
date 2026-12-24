---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: answer, unanswered, answered_at, refusal
generate: true
---
<!-- review:unreviewed -->

# `refuse` is `reject` and `answer` is `response`, in every file, path and locale key

The upgrade applies this alignment's rename table to the app's files and to its last upgrade point before it merges: every form of `refuse` becomes `reject`, and 58 names that held `answer` take new ones, in code, comments, paths and locale keys; the session script `session:mint` is `session:issue`, a name the CLI calls. Left to the app: one migration, its own lines that hold `answer`, and its own stored or monitored names.

## What & why

Two words said what other words already say. Every form of `refuse` is `reject`: the server rejects a request. `answer` is gone: a server sends a `response`, a function returns, a person decides on an invitation or replies to a message. The rule `replaced-word` of `pnpm cella style` flags both words in every file, path and locale key. `renames.json` holds the word pairs and 58 whole names; lines it would get wrong were settled by hand first.

## Blast radius

Every app. API fields (`rejectedIds`, `rejectionReasons`, `rejectedEmails`, an LTI tab's `blockReason`), five error types, 28 locale keys, three span attributes and one column changed name: `clientCacheVersion` rises and the app migrates. The table renames the app's own lines too; its `answer` lines stay the app's.

## Run

No script: the upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. To apply the table outside an upgrade:

```sh
pnpm cella align rename 20261223T1509-reject-and-response           # report only
pnpm cella align rename 20261223T1509-reject-and-response --write   # apply to the tracked files
```

## Manual steps

1. Read the rename commit for app lines that now read wrong: `git grep -n -i -E "reject(s|ed|ing)? to [a-z]"` over the app's own files finds "rejects to boot"; write "will not boot" or "does not". A rename can also join two names in one file: a function `refuse` beside a promise's `reject` parameter, a `refused` list beside a `rejected` count. The compiler and Biome report most of these; read the rename commit's diff of each of the app's own files that held both words before.
2. Run `pnpm generate --hints "$(cat cella/alignments/20261223T1509-reject-and-response/hints.json)"`: it renames `sync_state.answered_at` to `responded_at` and changes the check on `lti_contexts.import_issue`. Replace that check statement as `data.sql` says. An upgrade that also brings `20261223T1121-one-id` puts the two lines of `data.sql` at the top of that upgrade's generated migration and keeps the generated statement's `ADD CONSTRAINT` part in place: after the `tenant_id` drops the `UPDATE` fails on a database with rows, where the old triggers read `tenant_id` until the side effects run.
3. An app that stores either word (an enum value under a check, a column, an index, a jsonb key) adds its own rename hint and `UPDATE`: the table renames the app's code and never its migrations. In that same upgrade the app's `UPDATE` goes at the top too, with the drop of the check that holds the old value.
4. `pnpm cella style` lists each of the app's own lines with `answer`. Pick by meaning: a server sends a `response` or `returns` a status, a function `returns`, a person `decides` on an invitation or `replies` to a message, a promise `resolves`.
5. Caught by the compiler: an LTI tab's field is `blockReason` (the table made the app's `refusal` into `rejection`), with `ltiTabBlockReason` and `ltiTabBlockReasons`.
6. Caught by the compiler: the retention anchor is `decline` (the table made the app's `'refusal'` into `'rejection'`), with the locale key `retention_anchor.decline`.
7. Not caught by the compiler: a monitor's readers. A request span carries `rejection.type`, `rejection.status` and `rejection.reason`, and a browser step that got no response reports the handled error `no_response`, not `unanswered`.
8. Not caught by the compiler: an app's own SQL, runbooks or dashboards that hold `answered_at` or the import values `address_refused`, `token_refused` and `members_refused`.
9. An app that added a version to the browser database in `local-user-db.ts` moves it past 5: version 5 carries a parked edit's reason over.
10. The CLI rises to 0.24.0: the pentest adapter's field is `memberRejected`, and the drive helper is `issueSession`, which runs the backend script `session:issue` (`backend/scripts/issue-session.ts`). The table already wrote all three in the app's files.

## Verify

```sh
pnpm generate   # a second run reports the migration unchanged
pnpm cella style
pnpm check
pnpm test:registry
```
