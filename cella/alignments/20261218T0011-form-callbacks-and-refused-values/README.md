---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: CallbackArgs, restoreForm
---
<!-- review:unreviewed -->

# Forms call `onCreated`, `onSaved` or `onLeft`, and a refused create goes back through `restoreRefusedValues`

The `callback` prop and `CallbackArgs` are gone: `openCreateOrganizationDialog` and `WaitlistForm` take `onCreated`, `UpdateOrganizationForm` and `UpdateOrganizationDetailsForm` take `onSaved` with the saved organization, and `useLeaveChannel` and `JoinedButton` take `onLeft`. `unsavedStore.getState().restoreForm` is gone: a create refused after its form closed goes back to that form through `restoreRefusedValues` from `~/modules/common/form/refused-values`. This supersedes step 4 of alignment `20261215T0706-forms-and-fields`.

## What & why

`CallbackArgs` named three outcomes, `success`, `fail` and `settle`, and the template only ever sent `success`. Each form now takes a plain callback named for what happened. `restoreForm` wrote only into a form with no unsaved values: a `catch` that called it dropped the refused values behind newer ones, and after a reload no `catch` was left. `restoreRefusedValues` keeps them waiting until the form is empty, and the create's meta names the form after a reload.

## Blast radius

Apps that pass `callback` to a template form or hook, apps whose own forms use `CallbackArgs`, and apps that call `restoreForm`. The compiler finds each one. `openCreateOrganizationDialog` now requires its `onCreated`. No wire shape, cache or database change.

## Run

No script: manual.

## Manual steps

1. `callback` on a template form or on `useLeaveChannel` becomes `onCreated`, `onSaved` or `onLeft`, called with the saved row or with nothing: drop the `args.status` check and read the row from the argument, not from `args.data`.
2. An app form of its own that takes `callback?: (args: CallbackArgs<T>) => void` takes the same plain callbacks (`onCreated: (row: T) => void`, `onSaved: (row: T) => void`), or keeps `CallbackArgs` in a module of its own where it sends `fail` or `settle`.
3. A create that can be refused after its form closed, as an offline create, adds `unsavedFormMeta(formId)` to the `meta` of its mutation options, beside `suppressGlobalErrorToast`.
4. Its `onError` reads the form with `unsavedFormIdOf(meta)` and, when it finds one, calls `restoreRefusedValues(formId, values, settle)`: `values` are the form's values with the new row's `id`, and `settle` hears whether they landed or wait behind unsaved values.
5. Remove each `unsavedStore.getState().restoreForm(formId, values)` from a `catch`: step 4 replaces it, a replay after a reload included.

## Verify

```sh
git grep -nE "CallbackArgs|restoreForm" -- frontend/src   # only an app's own CallbackArgs
pnpm check
```
