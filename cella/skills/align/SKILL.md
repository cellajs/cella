---
name: align
description: Apply pending cella upstream alignments to an app after an upgrade. Lists the open alignments with pnpm cella align, runs each one's codemod or manual steps in order, reads the app code typecheck cannot judge, gates on pnpm check, records what was handled, reads the upgrade's commits to the reference modules for patterns no alignment covers, and reports each outcome in the upgrade PR.
---
<!-- review:reviewed by:flipvanhaaren (2026-12-12, 13f7db8e) -->

# Aligning an app with upstream cella

Run after a `pnpm cella upgrade`, or whenever its closing line reports open alignments. Alignments
live upstream; `pnpm cella align` reads them from the upstream commit the app last upgraded to. Work
them oldest first, since a later one assumes an earlier one ran, then gate the batch once and mark
it. Open alignments are a to-do list, not a gate: one left for later stays listed until it is marked.

## 1. Inventory

From the repo root, after a `pnpm install` when `package.json` changed since the last one. pnpm
otherwise installs before the script and prints its progress ahead of the JSON.

```sh
pnpm cella align --json
```

`alignments` carries the open ones, oldest first, each with `id`, `title`, `summary`, `kind`
(`codemod` or `manual`), `breaking`, `clientCacheBump`, `caughtBy` (`compiler`, `tests` or
`nothing`), `generate`, `grep` and `grepHits` (`{ file, line }` in the app's own and changed
files), `codemod`, `roots`, `url` (its README), `pr` and `prUrl` (the upstream PR that added it),
`sharedCommit` (other alignments from that PR) and `yourFiles` (files that PR changed which the app
pins, ignores or changed). Empty list: up to date, go to step 5.

Beside the list, `generate` holds the one generate command for the open schema alignments and a
`git show` command per `data.sql` they ship (null without one), and `upgrade` the upgrade's leads
for step 5 (null once the upgrade has merged).

## 2. For each open alignment, oldest first

Read the full README first (the list shows only its summary). It is not in the app's tree: `align show`
prints it, and before the upgrade has merged it reads the id from the fetched upstream:

```sh
pnpm cella align show <id>
```

- **`kind: codemod`**: report, read what it will touch, then apply. Files identical to upstream
  stay as they are; the rewrite only reaches code the app owns or changed:
  ```sh
  pnpm cella align run <id>                      # report over the README's roots
  pnpm cella align run <id> -- rewrite <roots>   # apply
  ```
  If the app renamed or added entities, pass the README's customization flag after `--` (e.g.
  `--extra-renames app-renames.json`); never edit the extracted script.
- **Both kinds**: work the numbered **Manual steps** wherever the app customized that code.
- **`yourFiles`**: the sync brought none of upstream's change to these files into the app's
  version (pinned, ignored), or merged it into an app edit. Read the PR's change per file
  (`git show <commit> -- <file>`) and port what applies.
- **`caughtBy: nothing`**: a green `pnpm check` proves nothing here. Open every grep hit and the
  app's own queries, parsers and tests near the changed behavior, and fix what still follows the
  old one (an app list query that joins memberships itself, a runtime zod parse of a reshaped
  field). For `caughtBy: tests`, the root `pnpm test` (full mode) is the check, run once for all of
  them in step 3.

Then run every follow-up in the README's **Verify** section (`pnpm sdk`, recalculation runbooks,
seed steps). A `pnpm generate` there waits for the one generate below.

**Several schema alignments in one sync make one migration.** Work the code steps of every open
alignment with `generate: true` first, then run the `generate.command` the list prints once, with
a name for the migration. It joins the alignments' `hints.json` files; a hint an alignment gives
only in its steps goes into `--hints` by hand. drizzle orders the statements for the combined diff, not per alignment: move each
one's hand-written statements (the `generate.dataSql` commands print them) to where its README
says, such as after an `ADD COLUMN` and before the `DROP` it feeds. A second generate must report no
changes.

## 3. Validate

While you work, `pnpm ts` lists the type errors of every package in one run. Right after the merge it
also writes the generated module lists and the route tree, which the typecheck reads. Once the steps of the
batch are worked:

```sh
pnpm check
```

and the root `pnpm test` when one of them is `caughtBy: tests`. On failure, fix within the scope of
the alignment it belongs to (or report the blocker) before recording. Never mark an alignment
handled over a red check.

## 4. Record

```sh
pnpm cella align mark <id…> --outcome <outcome,…>
```

Moves the ids from the pending list of `cella/cella.alignments.json` to its marks, with the outcome of
step 6; `--missed "<text>"` records what the README did not say. Mark ids that share an outcome
together. While the merge is staged, commit nothing: the rerun of `pnpm cella upgrade` commits the
marks and the code changes with it. On a committed upgrade, commit them together.

## 5. Read the reference modules

An alignment reports what breaks, and an addition breaks nothing: a prop the template's page starts
to pass, a permission it starts to ask, a helper its query moves to. The app's own product and
channel modules copied these patterns from `attachment` (product) and `organization` (channel).
Read every commit of the upgrade that changed those two modules: `upgrade.referenceCommits` lists
them, and `pnpm cella align` prints the same list.

```sh
new=$(node -p "require('./cella/cella.manifest.json').upstream.commit")
repo=$(node -p "require('./cella/cella.manifest.json').upstream.repo")
git show <hash> -- {backend,frontend}/src/modules/{attachment,organization}  # its change
gh pr view <number> --repo "$repo" --json body --jq .body                    # its why: the (#number) in the subject
git grep -n <identifier> "$new" -- cella/alignments                          # the alignments that name it
```

`upgrade.removedStillNamed` lists the operation ids and locale keys the upgrade removed that app
files still reference, each with its hits: every hit is a finding. Two empty lists end the step.

An app-owned module (`maintainer: 'app'`) whose entity
`shared/config/hierarchy-config.ts` declares with `.product` is the twin of `attachment`, one
declared with `.channel` the twin of `organization`; files pair by role with the name swapped
(`attachment-queries.ts` and `<name>-queries.ts`, `organization-page.tsx` and `<name>-page.tsx`).

- **Order**: the list puts commits without `!` in the subject first, since no alignment covers
  them. Then each `!` commit, for what no alignment specifies: grep the alignments for each identifier
  its diff changes. A change a later commit in the range rewrites is checked once, against the
  template file at `$new`.
- **Skip**: a commit or hunk that changes only tests, stories or comments, and a change with no
  counterpart in the app, such as attachment's file handling or what the organization alone does
  as the one channel per tenant (tenants, the lobby).
- **Finding**: a pattern change the twin has not followed, confirmed by opening the app file; grep
  the app's other modules of that kind for the same old form. Not a finding: what typecheck
  reports, what an alignment's steps cover, a twin that reaches the same result under its own name.
- **Act**: apply a mechanical finding (a missing prop, a swap to the template's helper) in the
  upgrade PR, gated by `pnpm check`. One that needs a decision (a change users see, a style change
  across many files) goes in the PR description (step 6).
- **Where it bites**: the app file and the template file at `$new` can look nearly the same, and
  only the diff shows that the template added something on purpose. An alignment finds the old form
  by its name, and a twin that wrote the same behavior another way shows only in the reference diff.

## 6. Report outcomes

The upgrade PR's description carries one table with a row per alignment of this upgrade, handled or
not. It stays when every row says `nothing`: upstream reads these tables to learn which alignments
were precise. `pnpm -s cella align report` prints it from the marks and the open list, and shipping
with `pnpm cella upgrade` writes it into the PR it opens.

| Column | Value |
|---|---|
| alignment | the id |
| outcome | `nothing` (marked with no change), `config` (app-owned config or a cache bump only), `generate` (a regenerate only), `code` (app code changed), `owed` (an operator step still to run), `open` (not marked, left for later) |
| missed | what the app had to do that the README did not say, or `-` |

Under the table, list the findings of step 5, applied or open, one line each: the upstream commit,
the template file, the app file and the change. Upstream reads a finding from a `!` commit as a
step its alignments missed.

A mark made after the PR opened changes the table: replace it with a fresh `align report`, written
through the REST API. `gh pr edit` does not update a description reliably, and not at all from a
cloud session.

```sh
gh api repos/{owner}/{repo}/pulls/<number> --jq .body > /tmp/body.md   # replace the table, add the findings
pnpm -s cella align report                                              # the table
gh api -X PATCH repos/{owner}/{repo}/pulls/<number> -F body=@/tmp/body.md
```

## Notes

- **Idempotency.** Codemods are no-ops on aligned code; a rerun after a partial failure is
  safe. Manual and SQL steps may not be; read before re-running.
- **`breaking: false`**: nothing breaks, and an app that copied the pattern follows where it
  serves the app. Mark it either way (`nothing` or `code`): an unmarked one stays listed as open.
- **Before alignments.** An app whose last upgrade predates `cella/alignments/` reads the migration notes
  that preceded them at the commit before they were removed:
  ```sh
  git show "$(git log -1 --format=%H --diff-filter=D cella-upstream/main -- cella/migrations)^:cella/migrations/<id>/README.md"
  ```
