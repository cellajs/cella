---
breaking: false
clientCacheBump: false
grep: access-change, access-paths.app.txt
---

# A pull request that changes access no longer needs the label access-change

CI no longer checks access paths: an app deletes its `cella/access-paths.app.txt`, which nothing reads, and may delete the `access-change` label.

## What & why

The lint job's step "Access paths need the access-change label" is gone, with `cella/check-access-paths.ts` and `cella/access-paths.txt`. CI no longer runs on a label set or removed. Setting the label by hand on every access change cost more than it caught.

## Blast radius

Apps that applied 20261208T0343-access-change-label. No code, data, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Delete `cella/access-paths.app.txt`; git history keeps the list.
2. Optionally delete the label: `gh label delete access-change --yes`.

## Verify

```sh
pnpm check
```

`git grep -n access-change` finds nothing outside `cella/alignments`.
