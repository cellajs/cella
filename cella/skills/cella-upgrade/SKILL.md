---
name: cella-upgrade
description: Drive a pnpm cella upgrade or analyze for an app forked from the cella template. Covers conflict triage (pinned, both-added tests, fork markers), alignment bookkeeping, silent auto-merge damage checks, and the drift decision matrix that keeps fork friction shrinking instead of growing.
---
<!-- review:reviewed by:flipvanhaaren (2026-12-12, ec03e413) -->

# Cella upgrade for a forked app

Run whenever the app pulls the cella template: `pnpm cella upgrade` (merge) or `pnpm cella analyze`
(dry-run drift report).

**Hard rule**: the CLI commits and ships the merge, never plain git. Each `pnpm cella upgrade` run
advances one stage (steps 6 and 7).

## Vocabulary

- **fork-owned**: exists only in the app; the upgrade never touches it. Preferred home for app code.
- **ignored / pinned**: the two path lists in `cella.config.ts`. Ignored: never merged. Pinned: the app copy
  always wins; the CLI restores every changed pinned file to HEAD right after the merge. No upstream
  hunk merges in and a pinned file never conflicts. Adopt upstream hunks by hand from the analyze list
  ("protected but behind upstream").
- **protected by name**: three kinds of path need no entry. A file with `.app.` in its name
  (`env.app.ts`, each file of `brand/`) is pinned: the template ships a stub and the app fills it, and a
  stub the app never changed still follows upstream. Generated output (a `gen` folder, a `.gen.` name,
  the images `pnpm cella brand` writes) and the folder of a module with `maintainer: 'app'` are ignored. That
  leaves `ignored` for content, config and deploy files, and `pinned` for a template file the app
  overrides whole, each entry with its reason.
- **fork marker**: `// fork: <why>` (css `/* fork: ... */`, md `<!-- fork: ... -->`, a ` * fork: ...` line in JSDoc, YAML `# fork: ...`) on every
  intentional app edit in a cella-owned file, one marker per contiguous edit, identifying the
  customization axis, not the diff; unmarked drift counts as accidental. JSON cannot carry
  markers: pin or ignore changed JSON files.

## 1. Preflight

1. Clean working tree, fresh branch (the upgrade creates `cella/upgrade/<date>` itself). A run that stops with
   `upstream needs @cellajs/cli ...` has changed nothing: run the `pnpm dlx '@cellajs/cli@<range>' upgrade` it
   prints. That version runs the merge, which brings the bump; rerun through the same command until
   `pnpm install` has put the new CLI in `node_modules`. A CLI before 0.3 has no such stop and merges with the
   old rules: compare `pnpm cella --version` with the `@cellajs/cli` range in upstream's root `package.json`
   (`git fetch cella-upstream && git show cella-upstream/main:package.json | grep @cellajs/cli`) first.
2. The merge uses `cella/cella.config.ts` as it stands, and that file never merges. Before the first
   run, read `git diff <last upgrade commit>..cella-upstream/main -- cella/cella.config.ts` (the commit is
   `upstream.commit` in `cella/cella.manifest.json`) and copy the `ignored` and `pinned`
   entries that fit the app, then commit. A path upstream newly ignores arrives as ordinary merged
   files otherwise.
3. Once the first run has merged, read the alignments that arrived (`pnpm cella align`, steps 1 and 2
   of the `align` skill) BEFORE resolving conflicts; conflicts usually belong to one of them.
4. Skim `git log --oneline <old>..cella-upstream/main`. Upstream commits that ADOPT this app's
   contributions come back as conflicts where ours = theirs + app code.

## 2. Conflict triage

Resolve in this order. Pinned files never conflict (see Vocabulary).

| Conflict shape | Resolution |
|---|---|
| Both-added (AA) test or module, ours = upstream + app cases | Take upstream verbatim (`git checkout --theirs`); move the app cases to an app-owned companion beside its source with a plain name of its own (`<source>-app.test.ts`), never inside a cella-owned file. |
| Cella-owned file with fork markers (UU) | Take theirs, grep the pre-merge version (`git show :2:<file> \| grep -n -A2 'fork:'`), re-apply exactly the marked deltas with their markers. |
| Cella-owned file, no markers, unclear delta | Suspect accidental drift. Diff `:2:` vs `:3:`: no intentional axis on the fork side, take theirs; intentional, re-apply WITH a new `// fork:` marker. |
| Generated output (sdk/gen, routeTree.gen, openapi cache) | Take either side; regenerate at step 4. |
| A migration folder the app regenerated under its own name, conflicting with upstream's change to its own folder | `backend/drizzle` is not synced: git's rename detection pairs the two folders. Keep the app's migration and apply the alignment's data statement to the app's folder. |

## 3. Silent-damage sweep

Auto-merge can drop fork lines in UNCONFLICTED files with no signal. Sweep after the merge, before
shipping. The first run leaves the merge staged, with or without conflicts; once the second run has
committed it (step 6), both sides of the comparison move:

```sh
# after the first run: the merge is staged, upstream is MERGE_HEAD
git diff HEAD --stat             # staged result vs pre-merge HEAD
git log -p MERGE_HEAD -1 --stat  # what upstream intended

# after the second run: the upgrade is committed, upstream is the commit the manifest records
upstream=$(node -p "require('./cella/cella.manifest.json').upstream.commit")
git diff HEAD~1 --stat           # upgrade commit vs pre-merge HEAD
git log -p "$upstream" -1 --stat # what upstream intended
```

For each auto-merged file in an area with `fork:` markers (grep them repo-wide as the map), verify
the marked lines survived; CI stays green until typecheck when one is dropped. A run that stops on
conflicts lists the auto-merged files that hold a marker apart from the others: start with those.

Ignored and pinned paths never merge; upstream changes there arrive only by hand. Read what
upstream changed since the last upgrade, as a range: `git diff <last upgrade commit>..<upstream> -- shared/config`
(`MERGE_HEAD` or `$upstream`, as above; the run prints this command for some paths). The form
`git diff HEAD <upstream>` shows the app's whole copy against the template's, which hides the change.
Do the same for every pinned path and every app-owned module folder (`maintainer: 'app'`) that started as
an upstream module. A changed export there shows up as type errors in template files.

An app with `cella/infra/description.app.yml` whose upgrade changed `cella/infra/description.yml`: run
`pnpm cella infra description --mode production` and read each value its stderr lists as replaced against
`git diff <last upgrade commit>..<upstream> -- cella/infra/description.yml`. Upstream's change to a value the app
replaces merges with no conflict, and the app's value still wins: keep it, move upstream's value into the app's file,
or drop the replacement. A key upstream renamed or removed under the app's patch fails the load, which identifies the app's
file.

## 4. Regenerate and gate

1. If any `*-db.ts` changed, run the generate command `pnpm cella align` prints: it joins the
   alignments' `hints.json` files, which hold the input for every rename. Never script input to
   drizzle's rename prompt. Without a terminal it rejects a rename prompt left without input and
   reports it: that input goes into `--hints`, as the [align skill](../align/SKILL.md) describes. `pnpm generate -- --explain`
   prints each planned statement first.
2. `pnpm sdk`, then `pnpm ts`, which works right after the merge: it writes the generated module lists
   and the app-owned `routeTree.gen.ts` first, and lists the errors of every package in one run.
   `pnpm --filter frontend routes` writes that tree alone. Then `pnpm --filter frontend build`.
3. Before trusting typecheck, delete stale caches: `find . -name "*.tsbuildinfo" -not -path "*/node_modules/*" -delete`.
4. `pnpm check` until clean, then the root `pnpm test` (full mode, what CI runs: a package's own
   `pnpm test` runs core mode and skips integration suites such as yjs), `pnpm test:storybook` and
   `pnpm unused`. Build again if a fix since step 2 touched the frontend.

## 5. Alignment bookkeeping

Run the [align skill](../align/SKILL.md). The alignment READMEs are not in the app's tree: read one
with `pnpm cella align show <id>`. An alignment whose change originated in this app or arrived
by an earlier upgrade is verified and marked, not re-applied. Its step 5 reads what the upgrade
changed in the reference modules, which no alignment reports when the change is an addition. The
marks feed `pnpm -s cella align report`, the outcome table of the PR description.

## 6. Commit, then drift triage

The first run merges and stages, and runs nothing the merge brought. The next run stages every edit
in the working tree, then runs `pnpm install` and `pnpm check` before it commits the merge. A run
whose check fails stops with the merge staged; breaking alignments that break the check are worked
before the first commit. After fixing (and after conflict resolution), rerun `pnpm cella upgrade` to
commit.
Never `git commit` the staged merge: a two-parent merge commit makes the squash-merged PR list the
entire upstream history. The CLI squash-commits the staged delta as a single-parent commit and
stops without pushing.

Then `pnpm cella analyze` (diffs committed HEAD in a worktree; content reverts only show after
commit; `--json` lists `{ path, status }` per file). Follow-up triage commits may use plain
`git commit`; only the staged merge needs the rerun. Per `drifted` file:

| Finding | Action |
|---|---|
| Same as the head of the app's own open upstream PR (`git fetch cella-upstream pull/<n>/head`, then `git diff FETCH_HEAD -- <path>` is empty) | Pending upstream: keep it, and take the PR's copy in a conflict. It clears at the first upgrade after the PR merges; upgrade after that merge where you can. |
| No fork marker, no known axis | Accidental drift: revert the file to upstream. |
| Generic improvement the app authored | Contribute upstream; do not protect. Nothing to run in the app: the template maintainers adopt it from the app's trunk with `pnpm cella adopt`, a template-side command that needs `forks` in the config. |
| App code inside a cella-owned barrel/registry | Move the app code to a fork-owned file, import it directly, revert the barrel. |
| The app's own file in a cella-owned folder (a seed, a test, a helper in `shared/src`) | Keep its plain name, with no entry: the upgrade merges only what the template ships, and `.app.` marks a file the template reads. |
| Real fork axis on a cella-owned file | Every delta gets a `// fork:` marker. Pin only after auto-merge has mangled the file at least once. |
| App identity (locales, release config, root docs) | Add to `ignored` (never merged). The brand needs no entry: `brand/` is pinned by name and `pnpm cella brand` writes the rest. |
| Fork axis shared by several files | Extension-point request: ask upstream for an empty `<what>.app.<ext>` stub the fork fills (`env.app.ts`, `secret-columns.app.ts`), then drop the pins it replaces. |

Target state per upgrade: `diverged 0`, `behind 0`, every `drifted` file has a designated action, and
`pinned` did not grow except for documented temporary pins with an unwind condition. Every entry of
`pinned` is a template file overridden whole: a candidate for an `.app.` stub upstream.

## 7. Finish

Ship with `pnpm cella upgrade` (on a committed upgrade branch it flattens any merge commits, pushes, and
opens the PR). Never ship with plain `git push` + `gh pr create`: that skips the flatten safety
net. The same rerun repairs an existing bloated upgrade PR: it rewrites the branch to a single
commit with identical content and force-pushes with lease.

PR description: upstream range, conflicts and resolution shape, the outcome table (`align report`;
the shipping run writes it) with the align skill's findings, drift delta (before/after analyze counts).
