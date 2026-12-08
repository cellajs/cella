---
breaking: true
clientCacheBump: false
caughtBy: tests
generate: true
---

# A channel row keeps the ids of the channels above it

Run `pnpm generate` after the upgrade: the immutability trigger of each channel table below the organization now refuses a change of its ancestor id columns (`organization_id` and each level of `hierarchy.getOrderedAncestors`), as `<table>_immutable_keys` in `backend/src/db/immutability-triggers.ts`. Product ancestor columns stay writable: `moveProductOp` writes them.

## What & why

A channel row's ancestor ids were fixed by application code alone, and the rows of its subtree carry the same ids: a channel moved to another parent would leave its products and memberships deciding under the old one. The database now refuses the write, as it does for a product's `organization_id`.

## Blast radius

Apps with a channel below the organization: raak's workspace and project, projectcampus' course, section and project. Neither app writes one of these columns after insert. The side-effects migration changes; no lens, no cache bump. The template's SQL is unchanged: its only channel is the organization.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder: one function per channel table below the organization.
2. Read each app update of a channel table: one that writes an ancestor id column answers 500 and its log names the trigger. A menu parent that is no hierarchy ancestor, such as raak's project `workspaceId`, stays writable.

## Verify

```sh
pnpm generate
pnpm check
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run tests/integration/rls-security.test.ts
```

The immutability cases list each ancestor column of a seeded channel table and pass.
