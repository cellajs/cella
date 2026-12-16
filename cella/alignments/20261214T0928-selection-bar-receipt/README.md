---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: data-receipt
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 339345ed) -->

# The selection bar shows no receipt

`SelectionActionBar` takes no `receipt` and no `onReceiptEnd`. An app that reported an action's outcome in the bar reports
it where the outcome shows: beside the rows that changed, in the button that was pressed, or in a toast for a failure.

## What & why

After an action the bar could swap its buttons for a line of text with an undo or retry button, the receipt. The props
`receipt` and `onReceiptEnd`, the `SelectionReceipt` shape and the `[data-receipt]` element are gone: the bar always
shows its children and the clear button. An outcome now shows where it happened, and the bar's actions stay in reach
after each one.

## Blast radius

Only an app that passes `receipt` to `SelectionActionBar`. No database change and no `clientCacheVersion` bump. An app
whose bars pass `count`, `onClear` and children has nothing to do.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler: delete `receipt` and `onReceiptEnd` from each `SelectionActionBar`, with the state that fed them.
2. Report a failed action with `toaster.error`, and a success where it shows: an undo beside the changed rows, or a check in the pressed button.
3. Not caught by the compiler: a test or a stylesheet that selects `[data-receipt]`.

## Verify

```sh
pnpm check
```
