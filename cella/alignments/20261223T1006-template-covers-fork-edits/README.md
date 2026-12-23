---
breaking: false
clientCacheBump: false
grep: quietChannelTypes, sampleValues, takeQuery
---
<!-- review:unreviewed -->

# Edits apps made to the retention job, five backend tests, knip, vitest and search are in the template

An app whose copy of a file listed under Manual steps holds an edit that does what the step says takes upstream's copy in
a conflict, and drops its own edit with its `// fork:` marker. Other edits in the same file stay, with their markers.

## What & why

The template holds these edits: `quietChannelTypes` in `retention-batches.ts`, the null move of channel ancestor columns
in `rls-security.test.ts`, the unchecked `getMyAuth` response, the fixture-first mock of `evolution-contract.test.ts`, the
least-role caller of `embedded-ids.test.ts`, the parameter examples of `read-sweep.test.ts`, one knip glob over
`modules/marketing`, the `*/vitest.config.ts` projects glob and `takeQuery` for a recent search.

## Blast radius

Nothing breaks: an app that carries none of these edits has nothing to do. Upstream's copy changes nothing for the
template's own hierarchy, tests or requests. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `backend/src/db/retention-batches.ts`, `retention-schedule.ts`: drop an edit that keeps a channel type nothing sits below from the quiet archive.
2. `backend/tests/integration/rls-security.test.ts`: drop an edit that passes `null` as `moved` for a channel's ancestor column.
3. `backend/tests/security/identity-removal.test.ts`: drop an edit that turns off the `getMyAuth` response check.
4. `backend/src/core/schema-evolution/tests/evolution-contract.test.ts`: drop an edit that reads an app type sharing a deep fixture name from the fixture.
5. `backend/tests/security/embedded-ids.test.ts`: drop an edit that gives the create-home caller the organization's least role.
6. `backend/tests/security/read-sweep.test.ts`: move the sample value of a parameter with a `pattern`, or a required query one with a `minLength`, into its schema as `example`.
7. `knip.jsonc`: drop the entries, and their comments, of files under `frontend/src/modules/marketing/`.
8. `vitest.config.ts`: drop a package added to `projects` that has a `vitest.config.ts` of its own.
9. `frontend/src/modules/common/search/use-search-words.ts`, `use-search-chips.ts`: drop an edit that takes a recent search's words in place of the field's (`takeQuery`).

## Verify

```sh
pnpm exec vitest list --filesOnly
TEST_SUITE=full pnpm exec vitest run --project=backend tests/integration/rls-security tests/security/embedded-ids tests/security/read-sweep tests/security/identity-removal src/core/schema-evolution/tests/evolution-contract
pnpm check
```

The list names the test files of every package with a `vitest.config.ts`.
