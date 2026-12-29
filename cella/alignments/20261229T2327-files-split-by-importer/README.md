---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# Nine files are split by who imports them, and exported functions stand in reading order

Repoint imports of the moved exports below. Then bring the app's own files along: the main function first with its parts in call order, and an export in a file of its own when its importers need nothing else from the file.

## What & why

A file that serves two groups of importers makes a reader pass over code they did not come for. `AGENTS.md` states when to split: look from 250 lines, and move exports whose importers need nothing else, when the two files would not import each other. A file with one main function starts with it, and a file of equal functions groups them by subject. No behavior changed.

## Blast radius

Breaking for an app file that imports a moved export. The order of an app's own files breaks nothing and follows by hand. No API, cache or database change.

## Run

No script: manual.

## Manual steps

1. `#/core/openapi-validation`: `checksAuthoringRules`, `noteDocumentedErrors`, `undocumentedErrorStatus`, `noteResponseSchemas` and `undeclaredResponseMembers` are in `#/core/response-checks`.
2. `#/lib/error-handler`: `extractPgError`, `constraintErrorType` and both error maps are in `#/lib/pg-errors`. An app's own entry in a map moves along.
3. `#/lib/transloadit`: the bundle functions are in `#/modules/bundle/helpers/bundle-assembly`, and `copyLinkImages` is in `#/modules/link-cards/helpers/copy-link-images`.
4. `auth/core/tokens/token-lifecycle` is `issue-tokens`, `link-tokens`, `cookie-tokens`, `code-tokens` and `handoff-tokens` in the same folder.
5. `lti-platform/operations/decide-lti-installation` is `approve-`, `update-` and `delete-lti-installation`, and `listLtiTabsOp` is in `list-lti-tabs`.
6. `shared/documents/validate-block-media-urls`: the link card functions and `linkCardTextMax` are in `shared/documents/link-card`.
7. `~/modules/common/page/tab-routes`: the redirect functions and `TabGuardMatch` are in `tab-guard`, and the tab sheet's history state is in `tab-sheet-state`.
8. `~/modules/common/blocknote/document-guard-extension`: everything but the extension and `DocumentFill` is in `helpers/document-limit`.
9. The app's own files: apply **Function style & file order** and **When to split a file** in `AGENTS.md`. Start with files of 250 lines or more, and leave template files as they arrive.

## Verify

```sh
pnpm check
```
