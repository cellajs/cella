---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: isSheet, inviteOnOpen
---

# Forms close the overlay that holds them, and lists drop their container flags

Forms lose `sheet` and `dialog`: each closes its sheet or dialog through `useOverlayClose()`. The `user.profile` context
loses `isSheet`, `MembersTable` takes `ownsPage` for `isSheet` and drops `inviteOnOpen`, `OrganizationsGrid` takes
`memberUserId`, and `AttachmentsCarousel` splits into `AttachmentViewer` (`attachment/attachment-viewer.tsx`) and the
mockup's `MockupCarousel`. `AttachmentRender` takes `item`, `active` and `className`.

## What & why

A form or list knew which overlay held it: a `sheet` or `dialog` flag removed a hard-coded overlay id after a save, and
`isSheet` travelled four layers to switch a list's URL search and focus view. Sheets now provide `OverlayCloseContext`
as dialogs and drawers do, so content closes whatever holds it. A list that shares its page says so once, with
`ownsPage`.

## Blast radius

Frontend only: app code that passes the removed props, reads `isSheet` in a profile tool, or copied the form flag into
its own forms. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Delete `sheet` and `dialog` where the app passes them to `UpdateOrganizationForm`, `UpdateUserForm`, `UpdateTenantForm`, `CreateOrganizationForm`, `InviteUsers`, `WaitlistForm` or `ContactForm`.
2. An app's own form with the same flag calls `useOverlayClose()?.close()` after its save and drops the flag, the hard-coded overlay id and the opener's `sheet`/`dialog`: projectcampus `course/update-course-form.tsx:32,51`, `course-section/update-course-section-form.tsx:32,51`, `project/update-project-form.tsx:33,55` (openers `courses-columns.tsx:25`, `course-sections-columns.tsx:25`, `projects-columns.tsx:25`), and the `dialog` of `course/create-course-form.tsx:42,76,140`, `course-section/create-course-section-form.tsx:42,75,129`, `project/create-project-form.tsx:49,105,217`. raak's `CreateTaskForm` `dialog` drives more than the close and stays.
3. `ContactForm` is the bare form: a page around it composes its heading and, when `useShowContactMap()`, a `ContactMap`, as `marketing/contact-page.tsx` does. `waitlistDialogId` is gone: the opener names its dialog id.
4. A `user.profile` tool reads no `isSheet`: its list keeps its search in memory and shows no focus view. raak `project/project-module.tsx:91-93` passes `saveDataInSearch={false}` and no `focusView`; raak `organization/organization-module.tsx:63-66` keeps its `!organizationId` guard around `<OrganizationsGrid memberUserId={user.id} />`; projectcampus `profile/profile-content.tsx:39,44` sets `saveDataInSearch` to `false`.
5. `MembersTable` takes `ownsPage={false}` for `isSheet`, and members `useColumns` takes `{ canUpdate, canRemove, ownsPage, entityType }`. raak `project/project-actions.tsx:14-21` renders `<MembersTable channel={project} ownsPage={false} />` and, when `inviteOnOpen` is set, calls `openInviteDialog({ channel: project, description, triggerRef })` after it creates the sheet: without `containerRef` the dialog opens over the page.
6. Import `CarouselItemData` from `~/modules/attachment/attachment-viewer` (raak `task/card/task-captures.tsx:6`). `AttachmentsCarousel` with `isDialog` is `AttachmentViewer`, whose `onSelect` replaces `saveInSearchParams`; without `isDialog` it is `MockupCarousel` in `marketing/mockup-carousel.tsx`. `headerButtonClass` is the literal `-my-1 shrink-0`.
7. `AttachmentRender` takes the slide as `item` for `url`, `type`, `filename`, `alt`, `original` and `pendingUpload`, `active` for `showButtons` and `className` for `containerClassName`; `imagePanZoom` and `itemClassName` go, and an image always pans and zooms.
8. `InputFormField` drops `onFocus`, `onBlur`, `readOnly`, `icon` and `labelClassName`: a field with an icon composes `FormField` and an `InputGroup`, as `ContactForm` does.

## Verify

Each changed form closes its sheet or dialog after a save, and stays on a settings page that holds it.

```sh
pnpm check
```
