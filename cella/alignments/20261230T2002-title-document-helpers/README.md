---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: emptyTitleDocument, seededTitleDocument, trimTitleDocument, titleDocumentHasBody, isSeedDocument, promoteTitle, titleDocumentFields, deriveTitleDocumentFields, title-document-fields, onTitleLengthChange
---
<!-- review:unreviewed -->

# The title document helpers are one file with fewer names

Replace the title document helpers an app calls. `emptyTitleDocument` and `seededTitleDocument` are `titleDocument(level, title)`, `titleDocumentSchema` takes the document alone, `titleDocumentColumns` is the whole registration, and `titleDocumentFields`, `promoteTitle`, `trimTitleDocument`, `isSeedDocument` and `titleDocumentHasBody` are gone.

## What & why

The title document code stood in two files and walked the same blocks three times. `~/modules/common/blocknote/helpers/title-document` now holds all of it: `titleDocument`, `splitTitleBlocks`, `settleTitleDocument`, `titleError`, `titleDocumentSchema` and `titleDocumentColumns`. `titleMaxLength` is in `shared/documents/document-limits`, and `deriveDescription` cuts `name` to it. The template's newsletter form is the first caller: its subject is the title of its document.

## Blast radius

Breaking for an app with a product whose description is a title document (projectcampus, edumaterials). Blocks nested under the title now count as body, and a line nested under an empty title becomes the title before a line below it. No API, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `emptyTitleDocument(level)` is `titleDocument(level)` and `seededTitleDocument(name, level)` is `titleDocument(level, name)`: the level stands first and has no default.
2. `titleDocumentSchema(description, name)` is `titleDocumentSchema(description)`: it reads the bound from `titleMaxLength` and drops the blank lines at the end too.
3. `titleDocumentFields` is gone: a create row takes `name: titleFromDocument(values.description)` and the parsed `description` as it is. A test that builds a row from raw values parses them with the form's schema first.
4. `promoteTitle` and `trimTitleDocument` are `settleTitleDocument`, which the schema runs.
5. `isSeedDocument` and `titleDocumentHasBody` are gone. The form field puts the blank default back when a document is emptied: delete an effect that reset an emptied document (edumaterials: the material form).
6. A form whose seed holds a title compares `splitTitleBlocks` of its document with that title itself (projectcampus: a submission).
7. `registerDescriptionColumns('<name>', titleDocumentColumns)` replaces `{ columns: titleDocumentColumns, derive: deriveTitleDocumentFields }`.
8. `titleMaxLength` comes from `shared/documents/document-limits`.
9. `splitTitleBlocks(blocks).body` holds the blocks nested under the title, which it left out: delete code that added them.
10. A backend that cut the derived name itself deletes the cut, as `deriveDescription` does it (projectcampus: `item/helpers/description.ts`; edumaterials: `material/material-document.ts`).
11. `ProductUpdateForm` takes `onTitleProblem` in place of `onTitleLengthChange`, for an app that renders it outside `ProductDocument`.

## Verify

```sh
pnpm check
git grep -n -E "emptyTitleDocument|seededTitleDocument|isSeedDocument|titleDocumentFields|promoteTitle" -- frontend/src   # prints nothing
```
