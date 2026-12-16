---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: useBeforeUnload, formContainerId, unsaved-changes, toastUnshownErrors
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c46cf956) -->

# Draft forms ask before unload and name their form id, and form bindings come from `modules/ui/form`

`Form` from `~/modules/ui/field` is `FormProvider` from `react-hook-form`, and `FormField`, `FormItem`, `FormLabel`, `FormControl`, `FormMessage` and `RequiredMark` come from `~/modules/ui/form`: the codemod rewrites both. A form built on `useFormWithDraft` drops its own `useBeforeUnload(form.isDirty)` and its `formContainerId`: `UnsavedBadge`, `ToolCard` and `openEditSheet` take the form's `formId`. A refused create restores through `draftStore.getState().restoreForm` and the `onDraftLoad` option, `onInvalid` toasts unshown errors by default, and every form field takes a `description`.

## What & why

The draft hook knows whether its form holds unsaved work, so it asks before unload and holds a waiting release itself, create forms included: an app form that only asked for itself changes nothing a reader notices. The badge reads the draft store by form id where it searched the DOM for a container. `field.tsx` keeps the layout parts, `form.tsx` the react-hook-form binding.

## Blast radius

An app with its own forms, settings cards or edit sheets, its own create-draft restore or `onInvalid` toast, or a fork of a select field. No database or cache change.

## Run

No script: manual.

## Manual steps

1. A form from `useFormWithDraft` drops `useBeforeUnload(form.isDirty)` and its import; a dirty form outside the draft hook keeps its call.
2. `useFormWithDraft(id, { formContainerId })` drops the option, and the `.unsaved-changes` class is gone.
3. `<UnsavedBadge title />` is `<UnsavedBadge title formId={id} />`, `<ToolCard formContainerId="x">` is `<ToolCard formId={xFormId(entity.id)}>` (the card loses its `id`), and `openEditSheet({ id, ... })` adds `formId`. Export the id function beside its form, as `updateOrganizationFormId` is.
4. App code that restored a refused create draft by hand calls `draftStore.getState().restoreForm(formId, values)` in its `catch` and passes `onDraftLoad: remountEditor` to `useFormWithDraft`.
5. An `onInvalid` that toasted the errors no field shows is the default `defaultOnInvalid` from `~/modules/common/form/form-on-invalid`: drop the argument and the app's own helper.
6. `description` is a prop of every form field beside a `label` (`BaseFormFieldProps`): drop an app's `& { description? }` on `ComboboxFormFieldProps`, and a fork of `select-combobox/combobox-select.tsx` or `timezone.tsx` that only added it takes the template's file.
7. A `ComboboxFormField` with `required` takes a `label`, and `SlugFormField` requires `label`.
8. `<FieldLayout orientation="horizontal">` is `<FieldLayout>`; `FieldGroup`, `FieldSeparator`, `FieldLegend`'s `variant` and `FieldError`'s `errors` are gone, and `FieldTitle`'s `data-slot` is `field-title`.
9. `SelectDrawer` takes `selected={[v]}` where it took `value={v}`.
10. A story or end-to-end test that found `SelectLanguages` as a `button` finds a `combobox`; a `SelectFormField` opens a drawer below `sm`, and the slug check is the query `slugAvailabilityQueryOptions`, sent once per typing pause.

## Verify

```sh
! git grep -nE "useBeforeUnload\(form\.isDirty\)|formContainerId|unsaved-changes|toastUnshownErrors" -- frontend/src
pnpm check
```
