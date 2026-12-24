---
name: a11y-review
description: Run the WCAG audit, fix what it finds, check each fix in the running app, and review the criteria the audit leaves open, recording every decision with its evidence in the conformance ledger.
---
<!-- review:reviewed by:flipvanhaaren (2026-12-12, a7ed3cbc) -->

# The accessibility audit loop

`pnpm cella a11y` decides what tools can prove and writes the ledger, `cella/a11y-ledger.json`. The rest it leaves open, with a packet per page for a reviewer. This skill is the procedure around it: run, fix, check the fix, rerun, review, record. The [CLI README](https://github.com/cellajs/cella-cli#a11y) owns the accessibility audit: its jobs and flags, partial runs, failed visits, how a row is decided and what publishing rejects. Agents also report failures that are not there. The rules below lean toward leaving a row open.

Passing automated checks shows that no failure was found, not that a criterion is met. Treat Supports from the audit as strong evidence, and spot-check it during the manual pass.

## Run

Hold a testbed for the fix loop (`pnpm testbed`, attached to your session). Partial runs (`pnpm cella a11y --states <ids>`) then skip its start. Every run prints its results folder: `.git/cella-a11y/` in the main checkout, the worktree's own git directory in a linked one. The files below are relative to that folder.

- A run with skipped visits writes no ledger. Fix the cause (a state's opener that no longer finds its button, a redirect) and run again. Read the visit's `failure-<mode>.png` and `.json` first: a step often fails on what an earlier one left behind, such as a page that fell into its error boundary.
- A probe that fails once and passes on a rerun was a timing miss; rerun before recording it.

## The scope

`cella/a11y.ts` lists the template's pages and states, following steps 2 and 3 of W3C's WCAG-EM: every page type, plus overlays such as dialogs, sheets and menus. It comes with an upgrade, together with the UI it describes. An app lists its own in `cella/a11y.app.ts` (`defineA11yApp` from `@cellajs/cli/a11y`): states it adds, base states it replaces under the same id, ids it removes, placeholders and a `prepare` step. Open a template overlay through the base's helpers (`openAccountSheet`, `openMenuSheet`, `openSearchSheet`), never with a copy of their steps: a copy misses the next change to the nav. The openers find buttons by their English names. An app with another default language changes those names. `forms` marks the states whose form the form probes test.

## Patterns for app UI

The template's accessibility fixes arrive through synced files only. An app's own components need the same patterns, and the audit reports what is missing once the scope lists their pages:

- **Names (1.1.1, 4.1.2)**: an icon-only button, toggle or link has a translated `aria-label`; a custom control states its role and state.
- **Focus (2.4.7)**: a custom focus target carries `focus-effect`. Never remove the ring (`focus-visible:outline-hidden`, `ring-0`) without another visible indicator.
- **Dragging (2.5.7)**: every drag (reorder, resize, move) has a button or key that does the same. A reorder moves through `ReorderHandle`, which has both.
- **Character keys (2.1.4)**: every hotkey needs Ctrl, Alt or Meta (`Mod`), as in `docs-layout.tsx`. A character alone or with Shift is never registered: there is no switch to turn shortcuts off.
- **Motion (2.2.2)**: animation follows the reduced-motion preference: `motion-safe:` on a start or end transform, `motion-reduce:` on a size transition or a looping keyframe, the root `<MotionConfig reducedMotion="user">` for `motion` components, `scrollBehavior()` for a scroll the app starts.
- **Dimmed text (1.4.3)**: dim text with a text step (`text-foreground-soft`, `text-muted-foreground`), never with opacity: `opacity-*` or `/70` lowers its contrast below what the token was measured at.

## The fix loop

1. Read the failures in `manual-pass.md` and `axe.json` (every failing element per rule and state).
2. Fix the cause in the component, not the instance: a token, a primitive in `frontend/src/modules/ui`, a shared form field.
3. Check the fix in the running app before trusting it. A short script in `.scratch/` opens a state of the scope signed in: `const { page, close } = await openState('<id>', { context })` from `@cellajs/cli/a11y`, also as a phone, a zoomed desktop or with motion allowed (`context` takes Playwright's context options). Run it through `pnpm testbed -- node .scratch/<script>.mjs`, which hands it the testbed's ports and database. Check the state the fix is about and one neighbor that shares the component.
4. Changes that alter data (a reorder, a mute) are put back before the next run: the audit opens the first organization the audit user administers, and a changed order changes which one that is.
5. Rerun the full audit. Rows the audit decides move by themselves.
6. A row a reviewer decided keeps its decision and its remark, which now describes the old code: decide it again once step 3 showed the fix holds.

Do not script what the tools already measure: contrast the audit takes from the pixels, in both color modes, and token contrast in `pnpm cella style`.

# Reviewing the open criteria

Use this part after a full audit, when `pnpm cella a11y report` lists open criteria.

## Preconditions

- A fresh `pnpm cella a11y` with no skipped visits.
- Packets in `review/<state>/`: `screenshot.png`, `tree.yml` (the accessibility tree a screen reader works from), `facts.json` (headings, landmarks, images, fields, label against name, other languages) and `tab-order.json`.
- The open rows and the tools' notes: `manual-pass.md`.

## Rules

1. **Evidence first.** Every finding identifies the state and the element: "org-members: the grid's sort buttons are named only 'button'". A decision without it is rejected.
2. **Cover the scope.** Supports means every state the criterion applies to was looked at. Say how many in the evidence.
3. **Verify a failure in the live page** before recording it: open the state, find the element, confirm in the DOM or the tree. A screenshot alone misleads (text in an image, an element below the fold).
4. **When unsure, record `open`** with what was seen. A wrong Supports reaches a published report; an open row costs a reviewer a minute.
5. **Stay inside the criterion.** Read its text in WCAG 2.2 Understanding first; note other problems for the row they belong to.
6. **Do not decide what needs assistive technology.** 4.1.2 and 4.1.3 get findings from the tree, never Supports: only a screen reader shows what is announced.
7. **Ignore development-only UI**: the debug menu, devtools and the "Sign in as the seeded admin" banner.
8. **A row that failed before becomes Supports only after its fix was driven in the running app.** Reading the diff is not evidence; say in the evidence what you did and what happened.

## What to check

From the packets alone:

| Criterion | Look at | Passes when | Common false alarm |
| --- | --- | --- | --- |
| 1.1.1 Non-text Content | `facts.images`, icon buttons in `tree.yml`, the screenshot | Each informative image and icon control has a name that serves the same purpose; decoration is hidden | An avatar next to the user's name is decoration |
| 1.3.1 Info and Relationships | Screenshot against `tree.yml` | What looks like a heading, list, table, group or label is one in the tree | A visual card grid needs no list role |
| 1.3.2 Meaningful Sequence | Order in `tree.yml` against reading order in the screenshot | The tree reads in an order that makes sense | Sidebars before main content |
| 1.3.3 Sensory Characteristics | Instructions in the text | None relies on shape, color, size, position or sound alone | "Above" and "below" with a named target |
| 1.4.1 Use of Color | Links in text, states, errors, badges, charts | Each also differs by text, icon, underline or shape | Decorative color |
| 1.4.5 Images of Text | Screenshot, `facts.images` | Text is text; logos are exempt | Screenshots shown as content |
| 2.4.1 Bypass Blocks | `facts.landmarks` | A main landmark or skip link on each page; an open overlay holds focus and needs none | |
| 2.4.3 Focus Order | `tab-order.json` positions against the screenshot | Focus follows the visual and logical order | A grid moves by arrow keys; sticky headers come first |
| 2.4.4 Link Purpose | Links in `tree.yml` | Each name, with its sentence or cell, tells where it goes | Repeated "Edit" inside a named row |
| 2.4.5 Multiple Ways | Navigation, search and links across states | Each page is reachable in two ways; steps in a process are exempt | |
| 2.4.6 Headings and Labels | `facts.headings`, `facts.fields` | Each describes its topic or purpose | |
| 2.5.3 Label in Name | `facts.labelNotInName` | Every entry's name contains its visible text | A count badge beside the label |
| 3.1.2 Language of Parts | `facts.otherLanguages`, text in another language | Such passages carry `lang`; names and technical terms are exempt | |
| 3.2.3, 3.2.4, 3.2.6 | Navigation, repeated controls and help across states | Same order, same names, help in the same place | |
| 3.3.2 Labels or Instructions | `facts.fields` | Each field has a visible label; required and format are stated | A search field with a labeled button |

From the source, with the tools' notes as the starting point: 1.2.1 to 1.2.5 and 1.4.2 (does the app publish media, or only play what users upload?), 2.2.1 (time limits: the session lifetime, sign-in challenges, toasts that close by themselves), 2.2.2 (motion that starts by itself), 2.5.1 and 2.5.7 (is there a button for every gesture and drag?), 2.5.2 (do actions fire on release?).

By driving the browser (the `verify` skill explains how to launch, sign in and drive): 3.2.2 (change each kind of field, nothing navigates), 3.3.3 (do error messages say how to fix the input?), 3.3.4 (can destructive actions be confirmed or undone?), 3.3.7 (multi-step flows), 2.1.1 (each function by keyboard: menus, dialogs, the grid, the editor, uploads), 1.4.11 (the audit measures the edge of form controls; measure icons that carry meaning and focus indicators at 3:1), 1.4.13 (hover a tooltip or card, press Escape: it closes, and the sheet or dialog around it stays), 2.5.8 (targets axe could not decide).

## Record

Write the decisions to a JSON file and record them in one go. A decision without sufficient evidence is rejected, and nothing is written.

```json
[
  { "id": "2.4.6", "status": "supports", "by": "agent", "evidence": "Read facts.headings and facts.fields of all 26 states: each heading labels its section, each field its content." },
  { "id": "1.1.1", "status": "partially-supports", "by": "agent", "remarks": "Icons in the attachment grid have no text alternative.", "evidence": "org-attachments: 3 file-type icons are img with no name (tree.yml); the other 25 states pass.", "where": ["org-attachments"] },
  { "id": "4.1.2", "status": "open", "by": "agent", "evidence": "tree.yml of all states: custom controls expose role, name and state. Needs a screen reader." }
]
```

```
pnpm cella a11y decide --file decisions.json
pnpm cella a11y report
```

`remarks` go into the published report: plain words for someone who uses the product, what does not work and how to get around it. `evidence` is for whoever checks the decision. An agent's decision is stored as `decidedBy: "agent"` and marked in the draft report. Because a missed failure would publish a wrong Supports, it stays provisional until a human confirms it with `--by human`. `manual-pass.md` lists what a human confirms and what needs assistive technology.

## In an app

- `cella/a11y-ledger.json` is the app's own (`ignored` in `cella/cella.config.ts`): the first full run writes it, and a ledger of another product is never read.
- `accessibilityReview` in `frontend/src/modules/legal/legal-config.app.ts` holds what the accessibility statement claims. `pnpm cella a11y report --publish` prints it from the app's ledger and puts the PDF under `frontend/public/static/common`; shorten its descriptions for the statement's reader.

## With sub-agents

Split by the three groups above, not by state: each sub-agent reads the packets once for its criteria. Sub-agents return decisions as JSON and record nothing. The orchestrator verifies every failure in the live page, drops what it cannot reproduce, and records the rest in one `decide` call.
