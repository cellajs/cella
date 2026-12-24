<!-- review:reviewed by:flipvanhaaren (2026-12-16, c21fd463) -->
# Alignments

When an upstream cella change rewrites a pattern across the codebase (a codemod sweep, a schema
shift, a renamed contract, a change in behavior), upstream code arrives already changed but
app-specific code still follows the old pattern. Each folder here is an alignment: it tells an app
how to bring its own code in line with one such change after an upgrade. Alignments stay in this repo:
the upgrade never copies this folder into an app, and apps read them with `pnpm cella align`.

## How it is structured

- **One folder per alignment**, named `<YYYYMMDDThhmm>-<slug>` (UTC, minute precision). The
  timestamp is the stable id and sort key; a date alone collides under high merge activity. Each
  folder holds a `README.md` (from [_TEMPLATE.md](./_TEMPLATE.md)) and whatever the change needs
  (codemod script, data files, SQL).
- **The README describes the alignment.** Its frontmatter says how far the change reaches and how
  an app finds its leftovers; the title and the paragraph under it are the summary. The codemod is
  the one non-test `.ts` file in the folder. There is no central index, so two PRs that each add
  an alignment never conflict. `pnpm style` checks the shape.
- **A folder goes once every app has upgraded past it and handled it.** A few stay as examples,
  named in the authoring steps below. Deleted alignments stay readable in the git history, those
  up to December 2026 at [the tree before that cleanup](https://github.com/cellajs/cella/tree/cd510d62e38528a32e53c7d65cbf7c00358f99d9/cella/alignments).

### Frontmatter

| Key | Value | Required |
|---|---|---|
| `breaking` | `true` when app-specific code has to follow, `false` when nothing breaks and an app that copied the pattern follows where it serves the app | always |
| `clientCacheBump` | `true` when upstream bumped `clientCacheVersion`: an app that sets its own bumps it too | always |
| `caughtBy` | `compiler` (typecheck flags every app site), `tests` (a test the app inherits fails), `nothing` (a behavior change only reading the app's code finds) | when `breaking: true` |
| `grep` | comma-separated identifiers, wire fields or config keys that app code may still use | no |
| `generate` | `true` when the change needs `pnpm generate` | no |
| `roots` | the codemod's default scan roots | beside a codemod |

A `renames.json` beside the README needs no key: the folder holding one is what the upgrade reads.

Besides what the frontmatter says, `pnpm cella align` reads from git which PR added each
alignment, which other alignments that PR carried, and which of its files the app pins, ignores or
changed. It searches the app's own and changed files for the `grep` terms; files identical to
upstream never count.

## For apps: after an upgrade

The upgrade records the alignments that arrive with it in the app-owned `cella/cella.alignments.json`, and every upgrade run
ends with a line such as `alignments: 94 of 97 handled · 3 open: pnpm cella align`. They are information, not a gate:
they stay listed until recorded. The [align skill](../skills/align/SKILL.md) works through them and reports each
outcome in the upgrade PR, which is how upstream learns which alignments were precise.

## For maintainers: authoring an alignment

Ship the alignment in the same PR as the breaking change:

1. Create `cella/alignments/<YYYYMMDDThhmm>-<slug>/README.md` from [_TEMPLATE.md](./_TEMPLATE.md)
   (`date -u +%Y%m%dT%H%M` for the prefix) plus the codemod / SQL / data files it needs. Nothing
   else to register.
2. Say how an app finds its leftovers. A rename the compiler flags is `caughtBy: compiler` and
   needs no `grep`. A behavior change is `caughtBy: nothing` and lists in `grep` what an app's own
   queries, parsers or tests would name: a table they join, a schema they parse, a config key.
3. Keep codemods entity-agnostic and driven by allow-lists or explicit maps, so apps extend them
   via a flag without editing the shipped script; parse flags with `node:util` `parseArgs`. The
   CLI's contract: it runs the codemod with `pnpm exec tsx` from the app root, passing
   `<inventory|rewrite> <roots…>` (`align run <id>` alone passes `inventory`), so those are the mode names.
   Apps run an extracted copy, so it imports only `node:*` and the root devDependencies, never
   another folder of this repo. [plain-names](./20261208T1026-plain-names/plain-names.ts) shows the shape to copy.
4. A schema change sets `generate: true` and ships what a combined generate needs: `hints.json`,
   the `--hints` array that settles drizzle's rename-or-create questions (a `create` hint for every
   new table or column in a diff that also drops one), and `data.sql`, the hand-written
   statements, each under a comment that says where it goes in the generated migration.
   [activity-actor-id](./20261110T1835-activity-actor-id/README.md) is a rename with hints alone;
   [share-links-replace-public](./20261207T2103-share-links-replace-public/README.md) adds `data.sql` and
   the hints an app writes for its own tables. A hand-written statement never identifies a trigger or a
   function of the side effects by name: they run after every folder, so a database built from nothing
   has none of them yet. Write `DISABLE TRIGGER USER`, `DROP TRIGGER IF EXISTS` or `DROP FUNCTION IF EXISTS`.
   The template's history is one baseline, so its own test run fails on a statement that breaks this.
5. A change to an app-owned path that template code reads from (a pinned file, an output of
   `pnpm cella brand`, `backend/drizzle`) is a breaking change for apps even when nothing else moves: the app's copy
   never updates. `pnpm style` asks for the alignment; `Alignment: none, <reason>` in a commit
   message settles it when apps have nothing to do.
6. A reference module (attachment, organization) that starts to call a shared helper another way
   gets a `breaking: false` alignment too: apps copied the old call into their own modules, as in
   [filter-builders](./20261208T0607-filter-builders/README.md). A fix to a step every app module
   copies ships as a shared function the reference calls, never as an edit to the reference alone: the
   compiler then names each copy.
7. In a security, permission or API-contract change, prefer one that leaves the app no step: the
   primitive enforces it, a check at load rejects the old form, or a test the app inherits fails.
   A README step is the last choice. [route-scope-gate](./20261207T2201-route-scope-gate/README.md) rejects at load.
8. A `caughtBy: nothing` alignment's **Verify** states the result to expect, such as a request and
   its status or a count that must be zero: a green `pnpm check` proves nothing there.
   [invitation-sender-check](./20261208T0124-invitation-sender-check/README.md) names both.
9. A rename of a word or of whole names ships as `renames.json`, a table the upgrade applies to the app's files and
   to its last upgrade point before it merges, so the rename itself brings no conflict. Make the template's own change
   with `pnpm cella align rename <id> --write`, and settle by hand first every line the table would get wrong.
   A stored name still needs `hints.json` and `data.sql`.
   [reject-and-response](./20261223T1509-reject-and-response/README.md) ships all three.
10. Each half of a change is its own step with its own expected result: "the schema omits the
   field" and "every response goes through `withActorRefs`" are two steps.

A `breaking: true` change without an alignment is what this system exists to prevent; treat it
like a missing `clientCacheVersion` bump.

### A miss an app reports

An upgrade PR's outcome table names in `missed` what an app had to do that the README did not say.
Upstream sorts each miss by its cause:

- The template was wrong or had no extension point: fix the template. A README line does not fix it.
- The README blurred a security, permission or API-contract step, and the miss does not come from that app's shape: while another app has not applied the alignment, its README may gain one generic step or **Verify** line.
- Anything else leaves the shipped README as it is, and its lesson goes into how the next alignment is written.
