---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: access-change, access-paths.app.txt, permissions.gen.md
---

# A pull request that changes access needs the label access-change

The CI lint job fails a pull request that changes a file listed in `cella/access-paths.txt` or `cella/access-paths.app.txt`, or deletes a test under `backend/tests/security/` or `backend/tests/integration/`, until the PR carries the label `access-change`. Each app creates the label once and lists its own access files in `cella/access-paths.app.txt`, which arrives as an empty stub.

## What & why

An access change, such as a widened cell in `permissions-config.ts`, read as one code edit among many and could pass review unseen. `cella/check-access-paths.ts` matches the PR's changed files, writes them and the diff of `shared/config/permissions.gen.md` to the job summary, and exits 1 without the label. CI reruns when a label is set or removed. A person sets it; an agent never does.

## Blast radius

Every app: without the label in the repository, no PR that touches an access path can pass `ci-passed`. No code, data, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Create the label once: `gh label create access-change --description "A person read this access change" --color B60205`.
2. List in `cella/access-paths.app.txt`, one path per line (`**` across folders), the app's own files that decide access: its own guards (an `xMiddleware` of type `x-guard` outside `backend/src/middlewares/guard`), helpers that build a read or write condition for its own tables, definer functions in its own migrations, and module code that admits someone without a membership, such as a join by share code.
## Verify

```sh
pnpm check
gh label list --search access-change   # one label
```

Open a PR that changes one cell in `shared/config/permissions-config.ts`: its diff shows one changed line in `shared/config/permissions.gen.md`, and the lint job fails at "Access paths need the access-change label" until a person sets the label, then passes on the rerun.
