---
breaking: false
clientCacheBump: false
---

# Large pastes become files, and files show as a grid

A paste over the editor's limit goes in as a file of its own type (`.md`, `.csv`, `.txt` or code), with a preview and
"Put in". Below the limit, Markdown goes in as the blocks BlockNote parses. Several files in a row show as a grid with one handle, and "Add files" adds no empty block first.
An app gets this with the template files and the `@blocknote/core` patch.

## What & why

A long paste slowed the editor and could outgrow the size a document stores. The document guard measures what a change would
store and refuses past the limit; a pasted file leaves the caret after it. The patch in `patches/`, named under
`patchedDependencies` in `pnpm-workspace.yaml`, fixes three BlockNote faults its comment lists.

## Blast radius

None for an app that never customized the BlockNote editor or its upload dialog. An app that calls `writeFileBlocks`,
`removeUnusedAddedBlock` or the dialog's `added` flag from its own code: the typecheck names each call.

## Run

No script: manual.

## Manual steps

1. Keep the `patchedDependencies` entry and `patches/@blocknote__core@0.57.0.patch` when the upgrade merges `pnpm-workspace.yaml`.

## Verify

Paste a few thousand lines of plain text into a description: it becomes a `.txt` file with a preview. Paste a short
Markdown list: it goes in as list blocks.

```sh
pnpm check
```
